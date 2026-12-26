import { inDate, regionMatches } from "./scope.mjs";
export { inDate, regionMatches };
import type { PolicyCoverage, PolicyEvidence, PolicyFilters, PolicySearchResult, RetrievalMode } from "./types";
import { listPolicies } from "@/lib/store";
import { dashscopeConfigured, rerankTexts } from "@/lib/ai/dashscope";
import { embedQuery, rankByVector, vectorIndexSize, vectorSearchEnabled } from "./vector";

const KEYWORDS = [
  "医保", "医疗", "缴费", "参保", "报销", "慢病", "异地", "新生儿", "共济", "门诊", "住院", "备案", "征缴",
  "学生", "助学", "资助", "奖学金", "贷款", "学费", "绿色通道", "勤工", "助学金", "生源地", "困难认定",
  "残疾", "残障", "老年", "高龄", "护理", "补贴", "津贴", "改造", "适老化", "特困", "辅具", "两项补贴", "代办", "上门",
];

const QUERY_EXPANSIONS: Record<string, string[]> = {
  交费: ["缴费", "参保"],
  缴纳: ["缴费", "参保"],
  看病: ["就医", "报销"],
  报销钱: ["报销", "待遇"],
  奖励: ["奖学金", "励志奖学金"],
  助学: ["学生资助", "助学金"],
  贷款: ["生源地贷款", "续贷", "首贷"],
  老人: ["老年", "高龄", "养老"],
  残障: ["残疾", "残障", "无障碍"],
  上门: ["代办", "上门服务"],
};

/** 每类事项里最容易“本地库没有、只能看当地公告”的要害项，用于覆盖率与核验触发判断。 */
const CRITICAL_FACTS: Record<string, string[]> = {
  medical_insurance: ["缴费标准", "集中征缴期", "待遇等待期", "资助标准"],
  student_aid: ["资助标准", "申请时间", "困难认定"],
  elderly_disability_service: ["补贴标准", "残疾等级", "受理部门"],
};

function expandedQuery(query: string, serviceType?: string): string {
  const additions = new Set<string>();
  for (const [source, targets] of Object.entries(QUERY_EXPANSIONS)) {
    if (query.includes(source)) targets.forEach((target) => additions.add(target));
  }
  if (serviceType === "medical_insurance") additions.add("医保");
  if (serviceType === "student_aid") additions.add("学生资助");
  if (serviceType === "elderly_disability_service") additions.add("公共服务");
  return `${query} ${Array.from(additions).join(" ")}`.trim();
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
  options: { limit?: number; mode?: RetrievalMode } = {},
): Promise<PolicyEvidence[]> {
  const result = await searchPoliciesWithCoverage(query, filters, options);
  return result.items;
}

/**
 * 精排：关键词分 → 融合向量相似度 → 可选云端重排。
 * 每一层失败都静默跳过，保证没有网络/没有 Key 时仍返回纯关键词结果。
 */
async function refine(query: string, scored: PolicyEvidence[], limit: number, mode: RetrievalMode) {
  const retrieval = { vector: false, rerank: false, indexSize: mode !== "keyword" && vectorSearchEnabled() ? vectorIndexSize() : 0 };
  if (!scored.length) return { items: scored, retrieval };
  // 向量在整个合规集合内召回，而不是只重排已经截断的关键词候选。
  let ranked = scored;

  if (retrieval.indexSize > 0) {
    const queryVector = await embedQuery(query);
    if (queryVector) {
      const similarity = rankByVector(queryVector);
      if (scored.some((item) => similarity.has(item.policyId))) {
        retrieval.vector = true;
        ranked = scored
          .map((item) => ({
            ...item,
            relevance: similarity.has(item.policyId)
              ? item.relevance * 0.6 + (similarity.get(item.policyId) ?? 0) * 0.4
              : item.relevance,
          }))
          .sort((a, b) => b.relevance - a.relevance);
      }
    }
  }

  ranked = ranked.slice(0, Math.max(12, limit * 2));
  if (mode === "rerank" && process.env.RAG_RERANK_ENABLED !== "false" && dashscopeConfigured() && ranked.length > 1) {
    const hits = await rerankTexts(query, ranked.map((item) => `${item.title}｜${item.quote}`), ranked.length);
    if (hits?.length) {
      const byIndex = new Map(hits.map((hit) => [hit.index, hit.score]));
      if (ranked.some((_, index) => byIndex.has(index))) {
        retrieval.rerank = true;
        ranked = [...ranked]
          .map((item, index) => ({
            ...item,
            relevance: Number((item.relevance * 0.75 + (byIndex.get(index) ?? 0) * 0.25).toFixed(2)),
          }))
          .sort((a, b) => b.relevance - a.relevance);
      }
    }
  }

  return { items: ranked, retrieval };
}

/**
 * 检索 + 覆盖信息。Skill 层需要 coverage 决定是否触发联网核验，
 * 因此同一次检索顺带把覆盖情况返回，避免重复扫库。
 */
export async function searchPoliciesWithCoverage(
  query: string,
  filters: PolicyFilters,
  options: { limit?: number; mode?: RetrievalMode } = {},
): Promise<PolicySearchResult> {
  const asOf = filters.asOf ?? new Date();
  const serviceType = filters.serviceType;
  const region = filters.region?.trim();
  const all = listPolicies().filter((item) =>
    (!serviceType || item.serviceType === serviceType) && inDate(item, asOf),
  );

  const local = region ? all.filter((item) => regionMatches(item.region, region)) : [];
  const national = all.filter((item) => item.region === "全国");
  const campusAward = serviceType === "student_aid" && /校(?:级|内)?奖学金/.test(query) && !/国家奖学金|励志奖学金/.test(query);
  const candidates = [...local, ...national].filter(item => !campusAward || /资助政策体系|校(?:内|级)?奖学金/.test(item.title));

  const normalized = expandedQuery(query, serviceType).toLowerCase();
  const matchedKeywords = KEYWORDS.filter((word) => normalized.includes(word));
  const limit = Math.min(Math.max(options.limit ?? 6, 1), 12);

  const scored = candidates
    .map((item) => {
      const haystack = `${item.title}${item.quote}${item.section ?? ""}`;
      const keywordHits = matchedKeywords.filter((word) => haystack.includes(word)).length;
      const titleHits = matchedKeywords.filter(word => item.title.includes(word)).length;
      const exactPhraseHit = query.trim().length >= 3 && haystack.includes(query.trim()) ? 0.08 : 0;
      const localHit = regionMatches(item.region, region);
      const regionBoost = localHit ? 0.12 : item.region === "全国" ? 0.04 : 0;
      const relevance = Math.min(1, Number((item.relevance * 0.72 + keywordHits * 0.035 + titleHits * 0.035 + regionBoost + exactPhraseHit).toFixed(2)));
      const regionReason = localHit
        ? `适用于${item.region}`
        : item.region === "全国"
          ? "全国政策摘要，地方标准需以当地经办机构为准"
          : `适用于${item.region ?? "相关地区"}`;
      return {
        ...item,
        origin: "local" as const,
        relevance,
        applicabilityReason: `${regionReason}；${item.applicabilityReason}；${keywordHits ? `命中 ${keywordHits} 个关键概念` : "按事项与地区过滤"}`,
      };
    })
    .filter((item) => item.relevance > 0)
    .sort((a, b) => b.relevance - a.relevance);

  const { items: rankedItems, retrieval } = await refine(query, scored, limit, options.mode ?? "rerank");
  // 同一政策可能同时命中多个概念；保留不同来源和地区层级，避免右侧证据被重复条目占满。
  const items: PolicyEvidence[] = [];
  const seenTitles = new Set<string>();
  for (const item of rankedItems) {
    const titleKey = `${item.region}:${item.title.split(/[_｜]/)[0].replace(/\s/g, "")}`;
    if (seenTitles.has(titleKey)) continue;
    seenTitles.add(titleKey);
    items.push(item);
    if (items.length >= limit) break;
  }

  return {
    items,
    coverage: policyCoverage(serviceType ?? "unknown", region, asOf),
    matchedKeywords,
    retrieval,
  };
}

/** 按 policyId 取完整条目；policy_get Skill 用它下钻条款。 */
export function findPolicyById(policyId: string): PolicyEvidence | undefined {
  return listPolicies().find((item) => item.policyId === policyId);
}
