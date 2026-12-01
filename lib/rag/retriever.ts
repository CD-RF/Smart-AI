import type { PolicyCoverage, PolicyEvidence, PolicyFilters, PolicySearchResult } from "./types";
import { listPolicies } from "@/lib/store";
import { dashscopeConfigured, rerankTexts } from "@/lib/ai/dashscope";
import { embedQuery, rankByVector, vectorIndexSize, vectorSearchEnabled } from "./vector";

const KEYWORDS = [
  "医保", "医疗", "缴费", "参保", "报销", "慢病", "异地", "新生儿", "共济", "门诊", "住院", "备案", "征缴",
  "学生", "助学", "资助", "奖学金", "贷款", "学费", "绿色通道", "勤工", "助学金", "生源地", "困难认定",
  "残疾", "残障", "老年", "高龄", "护理", "补贴", "津贴", "改造", "适老化", "特困", "辅具", "两项补贴", "代办", "上门",
];

/** 每类事项里最容易“本地库没有、只能看当地公告”的要害项，用于覆盖率与核验触发判断。 */
const CRITICAL_FACTS: Record<string, string[]> = {
  medical_insurance: ["缴费标准", "集中征缴期", "待遇等待期", "资助标准"],
  student_aid: ["资助标准", "申请时间", "困难认定"],
  elderly_disability_service: ["补贴标准", "残疾等级", "受理部门"],
};

function inDate(policy: PolicyEvidence, asOf: Date) {
  const start = policy.effectiveAt ? new Date(policy.effectiveAt) : null;
  const end = policy.expiredAt ? new Date(policy.expiredAt) : null;
  return (!start || start <= asOf) && (!end || end > asOf);
}

function normalizeRegion(value: string) {
  return value.replace(/[省市区县旗盟州]/g, "").trim();
}

/** 省/市/区上下级也算命中：用户填“河南省周口市”，仍能召回“河南省”条目。 */
export function regionMatches(policyRegion: string | null, region?: string): boolean {
  if (!policyRegion || !region?.trim() || policyRegion === "全国") return false;
  if (policyRegion === region) return true;
  const a = normalizeRegion(policyRegion);
  const b = normalizeRegion(region);
  if (a.length < 2 || b.length < 2) return false;
  return a.includes(b) || b.includes(a);
}

/**
 * 本地库对“某地区 + 某事项”的覆盖情况。
 * 覆盖不足时联网核验才有必要；覆盖充足时联网只会拖慢办理流程。
 */
export function policyCoverage(serviceType: string, region?: string, asOf: Date = new Date()): PolicyCoverage {
  const scoped = listPolicies().filter((item) =>
    (!serviceType || item.serviceType === serviceType) && inDate(item, asOf),
  );
  const local = region ? scoped.filter((item) => regionMatches(item.region, region)) : [];
  const national = scoped.filter((item) => item.region === "全国");
  const pool = local.length ? [...local, ...national] : national;
  const corpus = pool.map((item) => `${item.title}${item.quote}${item.section ?? ""}`).join("");
  const gaps = (CRITICAL_FACTS[serviceType] ?? []).filter((fact) => !corpus.includes(fact));
  return {
    region: region?.trim() || null,
    serviceType,
    localCount: local.length,
    nationalCount: national.length,
    covered: local.length > 0,
    gaps,
  };
}

/**
 * 轻量混合检索：事项 + 地区 + 时间硬过滤，关键词命中做相关性排序。
 *
 * - 地方库有匹配时，地方条目优先，同时保留全国条目作为兜底；
 * - 地方库没有匹配时，返回全国政策摘要，并明确提示地方标准需核对；
 * - 不做“只要提到医保就返回”的硬编码，学生资助、老年/残障同样可检索。
 */
export async function searchPolicies(
  query: string,
  filters: PolicyFilters,
  options: { limit?: number } = {},
): Promise<PolicyEvidence[]> {
  const result = await searchPoliciesWithCoverage(query, filters, options);
  return result.items;
}

/**
 * 精排：关键词分 → 融合向量相似度 → 可选云端重排。
 * 每一层失败都静默跳过，保证没有网络/没有 Key 时仍返回纯关键词结果。
 */
async function refine(query: string, scored: PolicyEvidence[], limit: number): Promise<PolicyEvidence[]> {
  if (!scored.length) return scored;
  const pool = scored.slice(0, Math.max(limit, 12));
  let ranked = pool;

  if (vectorSearchEnabled() && vectorIndexSize() > 0) {
    const queryVector = await embedQuery(query);
    if (queryVector) {
      const similarity = rankByVector(queryVector);
      if (similarity.size) {
        ranked = [...pool]
          .map((item) => ({
            ...item,
            relevance: Number((item.relevance * 0.6 + (similarity.get(item.policyId) ?? 0) * 0.4).toFixed(2)),
          }))
          .sort((a, b) => b.relevance - a.relevance);
      }
    }
  }

  if (process.env.RAG_RERANK_ENABLED !== "false" && dashscopeConfigured() && ranked.length > 1) {
    const hits = await rerankTexts(query, ranked.map((item) => `${item.title}｜${item.quote}`), ranked.length);
    if (hits?.length) {
      const byIndex = new Map(hits.map((hit) => [hit.index, hit.score]));
      if (byIndex.size) {
        ranked = [...ranked]
          .map((item, index) => ({
            ...item,
            relevance: Number((item.relevance * 0.75 + (byIndex.get(index) ?? 0) * 0.25).toFixed(2)),
          }))
          .sort((a, b) => b.relevance - a.relevance);
      }
    }
  }

  return ranked.slice(0, limit);
}

/**
 * 检索 + 覆盖信息。Skill 层需要 coverage 决定是否触发联网核验，
 * 因此同一次检索顺带把覆盖情况返回，避免重复扫库。
 */
export async function searchPoliciesWithCoverage(
  query: string,
  filters: PolicyFilters,
  options: { limit?: number } = {},
): Promise<PolicySearchResult> {
  const asOf = filters.asOf ?? new Date();
  const serviceType = filters.serviceType;
  const region = filters.region?.trim();
  const all = listPolicies().filter((item) =>
    (!serviceType || item.serviceType === serviceType) && inDate(item, asOf),
  );

  const local = region ? all.filter((item) => regionMatches(item.region, region)) : [];
  const national = all.filter((item) => item.region === "全国");
  const candidates = local.length ? [...local, ...national] : national.length ? national : all;

  const normalized = query.toLowerCase();
  const matchedKeywords = KEYWORDS.filter((word) => normalized.includes(word));
  const limit = Math.min(Math.max(options.limit ?? 6, 1), 12);

  const scored = candidates
    .map((item) => {
      const haystack = `${item.title}${item.quote}${item.section ?? ""}`;
      const keywordHits = matchedKeywords.filter((word) => haystack.includes(word)).length;
      const localHit = regionMatches(item.region, region);
      const regionBoost = localHit ? 0.12 : item.region === "全国" ? 0.04 : 0;
      const relevance = Math.min(1, Number((item.relevance * 0.72 + keywordHits * 0.05 + regionBoost).toFixed(2)));
      const regionReason = localHit
        ? `适用于${item.region}`
        : item.region === "全国"
          ? "全国政策摘要，地方标准需以当地经办机构为准"
          : `适用于${item.region ?? "相关地区"}`;
      return {
        ...item,
        origin: "local" as const,
        relevance,
        applicabilityReason: `${regionReason}；${item.applicabilityReason}`,
      };
    })
    .filter((item) => item.relevance > 0)
    .sort((a, b) => b.relevance - a.relevance);

  const items = await refine(query, scored, limit);

  return {
    items,
    coverage: policyCoverage(serviceType ?? "unknown", region, asOf),
    matchedKeywords,
  };
}

/** 按 policyId 取完整条目；policy_get Skill 用它下钻条款。 */
export function findPolicyById(policyId: string): PolicyEvidence | undefined {
  return listPolicies().find((item) => item.policyId === policyId);
}
