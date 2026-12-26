import { z } from "zod";
import { searchPoliciesWithCoverage, findPolicyById, policyCoverage, inDate, regionMatches } from "@/lib/rag/retriever";
import { fail, ok, parseArgs, type SkillDefinition } from "./types";

const SERVICE = z.enum(["medical_insurance", "student_aid", "elderly_disability_service"]);

/**
 * policy_search：把“检索”从流水线前置步骤变成模型可反复调用的工具。
 *
 * 关键差别在于检索词由模型改写：用户原话“给低保的父亲交医保”很难命中关键词，
 * 模型可以改写成“参保资助 低保 缴费标准”再查一次。
 */
export const policySearchSkill: SkillDefinition = {
  name: "policy_search",
  description:
    "在本地政策库中检索适用于当前事项、地区与年度的政策条目。当第一次检索结果不足或线索不对时，应改写检索词再次调用。返回条目 id、摘要、有效期与来源，id 用于最终引用。",
  tier: "local",
  timeoutMs: 7500,
  parameters: z.object({
    query: z.string().trim().min(1).max(120),
    region: z.string().trim().max(100).optional(),
    serviceType: SERVICE.optional(),
    year: z.string().regex(/^\d{4}$/).optional(),
    limit: z.number().int().min(1).max(8).optional(),
  }),
  jsonSchema: {
    type: "object",
    properties: {
      query: { type: "string", description: "检索词，用空格分隔关键词，例如：参保资助 低保 缴费标准" },
      region: { type: "string", description: "办理地区，省或市县，例如：河南省周口市" },
      serviceType: {
        type: "string",
        enum: ["medical_insurance", "student_aid", "elderly_disability_service"],
        description: "事项类型，不填则沿用当前任务",
      },
      year: { type: "string", description: "办理年份，四位数字，例如 2026" },
      limit: { type: "integer", minimum: 1, maximum: 8, description: "最多返回条数，默认 5" },
    },
    required: ["query"],
  },
  async execute(context, raw) {
    const parsed = parseArgs(policySearchSkill.parameters, raw);
    if (!parsed.ok) return fail("INVALID_ARGUMENT", parsed.message, true);
    const args = parsed.value as { query: string; region?: string; serviceType?: string; year?: string; limit?: number };
    const year = context.year ?? args.year;
    const asOf = year ? new Date(`${year}-12-31`) : context.asOf;
    // 事项类型以任务为准：模型不能靠换参数把检索串到别的事项库。
    const serviceType = context.serviceType && context.serviceType !== "unknown" ? context.serviceType : args.serviceType;
    const result = await searchPoliciesWithCoverage(
      args.query,
      { region: context.region ?? args.region, serviceType, asOf },
      { limit: args.limit ?? 5 },
    );
    return ok(
      {
        hits: result.items.map((item) => ({
          policyId: item.policyId,
          applicabilityReason: item.applicabilityReason,
          origin: item.origin,
          title: item.title,
          serviceType: item.serviceType,
          region: item.region ?? "全国",
          section: item.section ?? "",
          effectiveAt: item.effectiveAt,
          expiredAt: item.expiredAt,
          quote: item.quote,
          sourceUrl: item.sourceUrl,
          relevance: item.relevance,
        })),
        coverage: result.coverage,
        retrieval: result.retrieval,
        matchedKeywords: result.matchedKeywords,
        note: result.items.length
          ? "以下为本地政策库条目；引用时只能使用 policyId。"
          : "本地库没有命中条目，需要改写检索词或告知用户缺乏本地依据。",
      },
      { source: "local", citeIds: result.items.map((item) => item.policyId) },
    );
  },
};

/** policy_get：模型想下钻某一条款的完整原文，而不是只看 6 条摘要。 */
export const policyGetSkill: SkillDefinition = {
  name: "policy_get",
  description: "按 policyId 读取本地政策条目的完整摘要、适用地区、有效期与官方来源。用于补全 title/quote 没写清的细节。",
  tier: "local",
  timeoutMs: 2000,
  parameters: z.object({ policyId: z.string().trim().min(3).max(120) }),
  jsonSchema: {
    type: "object",
    properties: { policyId: { type: "string", description: "policy_search 返回的 policyId" } },
    required: ["policyId"],
  },
  async execute(context, raw) {
    const parsed = parseArgs(policyGetSkill.parameters, raw);
    if (!parsed.ok) return fail("INVALID_ARGUMENT", parsed.message, true);
    const { policyId } = parsed.value as { policyId: string };
    const item = findPolicyById(policyId);
    if (!item || (context.serviceType !== "unknown" && item.serviceType !== context.serviceType)
      || !inDate(item, context.asOf) || (item.region !== "全国" && !regionMatches(item.region, context.region))) return fail("NOT_FOUND", `本地政策库没有 ${policyId} 这条记录。`, false);
    return ok(
      {
        policyId: item.policyId,
        title: item.title,
        region: item.region ?? "全国",
        section: item.section ?? "",
        effectiveAt: item.effectiveAt,
        expiredAt: item.expiredAt,
        quote: item.quote,
        sourceUrl: item.sourceUrl,
        applicabilityReason: item.applicabilityReason,
      },
      { source: "local", citeIds: [item.policyId] },
    );
  },
};

/** policy_coverage：判断“本地到底有没有这个地方的规定”，也是触发联网核验的判据。 */
export const policyCoverageSkill: SkillDefinition = {
  name: "policy_coverage",
  description:
    "查询本地政策库对某事项、某地区的覆盖情况，返回本地条目数、全国条目数与缺失要害项。覆盖为 false 时，说明地方标准只能靠官方公告确认。",
  tier: "local",
  timeoutMs: 2000,
  parameters: z.object({
    region: z.string().trim().max(100).optional(),
    serviceType: SERVICE.optional(),
    year: z.string().regex(/^\d{4}$/).optional(),
  }),
  jsonSchema: {
    type: "object",
    properties: {
      region: { type: "string", description: "办理地区" },
      serviceType: { type: "string", enum: ["medical_insurance", "student_aid", "elderly_disability_service"] },
      year: { type: "string", description: "办理年份，四位数字" },
    },
  },
  async execute(context, raw) {
    const parsed = parseArgs(policyCoverageSkill.parameters, raw);
    if (!parsed.ok) return fail("INVALID_ARGUMENT", parsed.message, true);
    const args = parsed.value as { region?: string; serviceType?: string; year?: string };
    const year = context.year ?? args.year;
    const serviceType = context.serviceType && context.serviceType !== "unknown" ? context.serviceType : (args.serviceType ?? "unknown");
    const coverage = policyCoverage(
      serviceType,
      context.region ?? args.region,
      year ? new Date(`${year}-12-31`) : context.asOf,
    );
    return ok(
      { ...coverage, note: coverage.covered ? "本地库已收录该地区条目。" : "本地库未收录该地区专门条目，地方标准需联网核验或向经办机构确认。" },
      { source: "local" },
    );
  },
};
