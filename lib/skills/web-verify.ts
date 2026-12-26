import { z } from "zod";
import { randomUUID } from "node:crypto";
import { searchWeb, type VerificationSummary, type WebResult, type WebSearchOutcome } from "@/lib/ai/web-search";
import type { PolicyEvidence, PolicyVerification, VerificationVerdict } from "@/lib/rag/types";
import { markPolicyVerified, recordVerificationRow, savePolicyDraft } from "@/lib/store";
import { fail, ok, parseArgs, type SkillDefinition } from "./types";

/**
 * 联网核验：不是“把搜索结果贴上去”，而是拿本地条目里的事实去官方原文里对一遍，
 * 输出 一致 / 冲突 / 无法核验 三种结论。
 *
 * 三条硬约束：
 * 1. 只看官方域名（默认 *.gov.cn，可用 WEB_VERIFY_DOMAIN_ALLOWLIST 追加）；
 * 2. 必须抓到页面正文并抽到对应段落，抽不到就是“无法核验”，不是“一致”；
 * 3. 冲突时绝不覆盖本地条目，只把冲突显式抛给用户与人工确认。
 */

const VERIFY_CACHE_TTL = Number(process.env.WEB_VERIFY_CACHE_TTL_MS) || 24 * 60 * 60 * 1000;
const cache = new Map<string, { at: number; value: PolicyVerification }>();
const SERVICE_TYPE = z.enum(["medical_insurance", "student_aid", "elderly_disability_service"]);

export function webVerifyEnabled(): boolean {
  if (process.env.WEB_SEARCH_DISABLED === "true") return false;
  if (process.env.WEB_VERIFY_ENABLED === "false") return false;
  return true;
}

export function officialAllowlist(): string[] {
  const extra = (process.env.WEB_VERIFY_DOMAIN_ALLOWLIST ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase().replace(/^\./, ""))
    .filter(Boolean);
  return Array.from(new Set(["gov.cn", ...extra]));
}

export function isOfficialUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol) || parsed.port || parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    return officialAllowlist().some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

/**
 * 把“380元 / 1.2万元 / 30个工作日 / 60%”抽成可对比的量。
 * 单位先归一，否则“万元”和“元”会被误判成冲突。
 */
export function extractFactUnits(text: string): string[] {
  const units: string[] = [];
  const pattern = /(\d+(?:\.\d+)?)\s*(万元|元|%|％|个工作日|工作日|天|个月|月|年|日|岁)/g;
  for (const match of text.matchAll(pattern)) {
    const value = Number(match[1]);
    const unit = match[2];
    if (!Number.isFinite(value)) continue;
    if (unit === "万元") units.push(`${value * 10000}元`);
    else if (unit === "元") units.push(`${value}元`);
    else if (unit === "%" || unit === "％") units.push(`${value}%`);
    else if (unit === "个月" || unit === "月") units.push(`${value}月`);
    else if (["年", "日", "岁"].includes(unit)) units.push(`${value}${unit}`);
    else units.push(`${value}天`);
  }
  return Array.from(new Set(units));
}

function unitKind(unit: string): string {
  if (unit.endsWith("元")) return "元";
  if (unit.endsWith("%")) return "%";
  if (unit.endsWith("天")) return "天";
  if (unit.endsWith("月")) return "月";
  return unit.slice(-1);
}

/** 取 claim 里的实词做重合度判断：中文按二字切片，避免依赖分词库。 */
export function claimTerms(text: string): string[] {
  const tokens = text.replace(/[，。、；：（）()“”"'《》\s]/g, " ").split(/[^\u4e00-\u9fa5A-Za-z0-9]+/u).filter(Boolean);
  const terms = new Set<string>();
  for (const token of tokens) {
    if (/^\d+$/.test(token) || token.length < 2) continue;
    if (token.length <= 3) terms.add(token);
    else for (let index = 0; index + 2 <= token.length; index += 2) terms.add(token.slice(index, index + 2));
  }
  return Array.from(terms).slice(0, 24);
}

function overlap(text: string, terms: string[]): number {
  return terms.filter((term) => text.includes(term)).length;
}

export type ClaimComparison = { verdict: VerificationVerdict; confidence: number; note: string; snippet: string };

/**
 * 核验判定（纯函数，便于单测）：
 * - 数值/期限对不上 → 冲突；
 * - 数值一致或表述高度重合 → 一致；
 * - 命中页面与该条无关 → 无法核验。
 */
export function compareClaim(claim: string, snippets: string[]): ClaimComparison {
  const terms = claimTerms(claim);
  const scored = snippets
    .map((snippet) => ({ snippet, hits: overlap(snippet, terms) }))
    .filter((item) => item.hits >= 1)
    .sort((a, b) => b.hits - a.hits);
  if (!scored.length) {
    return { verdict: "unverified", confidence: 0.2, note: "官方页面未出现与该条目对应的原文段落。", snippet: "" };
  }
  const best = scored[0];
  const claimUnits = extractFactUnits(claim);
  const pageUnits = extractFactUnits(best.snippet);

  if (claimUnits.length && best.hits >= 2) {
    const conflicting = claimUnits.filter((unit) =>
      pageUnits.some((page) => unitKind(page) === unitKind(unit)) && !pageUnits.includes(unit),
    );
    if (conflicting.length) {
      return {
        verdict: "conflicting",
        confidence: 0.75,
        note: `官网原文数值与本地条目不一致（本地：${conflicting.join("、")}），需人工核对后更新条目。`,
        snippet: best.snippet,
      };
    }
    if (claimUnits.every((unit) => pageUnits.includes(unit))) {
      return { verdict: "consistent", confidence: 0.8, note: "官网原文出现与本地条目一致的关键数值。", snippet: best.snippet };
    }
  }

  if (claimUnits.length) {
    return { verdict: "unverified", confidence: 0.3, note: "官网缺少部分关键数值，无法判定一致。", snippet: best.snippet };
  }
  const need = Math.max(3, Math.ceil(terms.length * 0.7));
  if (best.hits >= need) {
    return { verdict: "consistent", confidence: 0.6, note: "官网原文与本地条目表述一致（无可对照数值）。", snippet: best.snippet };
  }
  return { verdict: "unverified", confidence: 0.35, note: "官网命中页面与该条目的表述不足以下一致判断。", snippet: best.snippet };
}

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)));
}

/** 只留正文：去掉脚本、样式、导航区，否则关键词会命中菜单和推荐位。 */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
      .replace(/<header[\s\S]*?<\/header>/gi, " ")
      .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
      .replace(/<\/(p|div|li|tr|h\d|section|article)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\u3000]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/** 抽取与 claim 相关的段落：先切句，再按实词命中数排序。 */
export function pickSnippets(text: string, terms: string[], max = 2): string[] {
  const sentences = text
    .split(/[。！？；\n]/)
    .map((item) => item.replace(/\s+/g, " ").trim())
    .filter((item) => item.length >= 12 && item.length <= 220);
  const scored = sentences
    .map((sentence) => ({ sentence, hits: overlap(sentence, terms) }))
    .filter((item) => item.hits >= 2)
    .sort((a, b) => b.hits - a.hits);
  return scored.slice(0, max).map((item) => item.sentence);
}

type FetchedPage = { url: string; title: string; text: string; snippets: string[]; retrievedAt: string };

export async function fetchOfficialPage(url: string, timeoutMs: number, allowed = isOfficialUrl): Promise<FetchedPage | null> {
  if (!allowed(url)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(600, timeoutMs));
  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        "Accept-Language": "zh-CN,zh;q=0.9",
        Accept: "text/html,application/xhtml+xml",
      },
      redirect: "error",
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) return null;
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType && !/text\/html|application\/xhtml\+xml|text\/plain/i.test(contentType)) return null;
    if (!response.body) return null;
    const reader = response.body.getReader();
    const decoder = new TextDecoder(/charset=["\x27]?(?:gbk|gb2312|gb18030)/i.test(contentType) ? "gb18030" : "utf-8");
    let raw = "";
    try {
      while (raw.length < 300_000) {
        const part = await reader.read();
        if (part.done) break;
        raw += decoder.decode(part.value, { stream: true });
      }
      raw += decoder.decode();
    } finally { await reader.cancel().catch(() => undefined); }
    const text = htmlToText(raw);
    if (text.length < 120) return null;
    const title = decodeEntities((raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim()).slice(0, 120);
    return { url, title: title || url, text, snippets: [], retrievedAt: new Date().toISOString() };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export type VerifyClaimInput = {
  id: string;
  text: string;
  policyId?: string;
  title?: string;
};

export type VerifyOptions = {
  taskId: string;
  region?: string;
  year?: string;
  serviceType: string;
  officialOnly?: boolean;
  maxPages?: number;
  totalTimeoutMs?: number;
  /** 本地库是否已收录该地区；未收录时把核验一致的官方原文落成待入库草稿。 */
  regionCovered?: boolean;
};

export type VerifyOutcome = {
  results: Map<string, PolicyVerification>;
  web: WebSearchOutcome;
  trace: { queries: string[]; pagesFetched: number; provider: string | null };
};

const EMPTY_OUTCOME: WebSearchOutcome = { used: false, provider: null, results: [], note: "已依据政策库整理，可前往官网查阅原文。" };

/** 检索自带 7 秒超时，这里再套一层总预算，避免核验把一个 6 秒的窗口拖成十几秒。 */
function searchWithinBudget(query: string, deadline: number, taskId?: string): Promise<WebSearchOutcome> {
  const budget = Math.min(4000, Math.max(800, deadline - Date.now()));
  return Promise.race([
    searchWeb(query, { taskId }),
    new Promise<WebSearchOutcome>((resolve) => {
      setTimeout(() => resolve({ used: false, provider: null, results: [], note: "联网检索超出本次预算。" }), budget);
    }),
  ]);
}

/**
 * 官方结果排序：同样是 gov.cn，也要先抓“本省医保局”而不是某个无关委办局。
 * 排序只影响抓取顺序，不改变“只认官方域名”的硬约束。
 */
function rankHits(items: WebResult[], region: string | undefined, claim: VerifyClaimInput): WebResult[] {
  const regionKey = (region ?? "").replace(/[省市区县旗盟州]/g, "").slice(0, 4);
  const terms = claimTerms(claim.text).slice(0, 6);
  const score = (item: WebResult): number => {
    let value = 0;
    if (item.url.includes(".gov.cn")) value += 2;
    if (regionKey && item.title.includes(regionKey)) value += 2;
    value += Math.min(3, terms.filter((term) => item.title.includes(term)).length);
    return value;
  };
  return [...items].sort((a, b) => score(b) - score(a));
}

/** 核验主流程：检索官方页 → 抓正文 → 抽段 → 比对 → 落库。总耗时受 totalTimeoutMs 硬约束。 */
export async function verifyClaims(claims: VerifyClaimInput[], options: VerifyOptions): Promise<VerifyOutcome> {
  const results = new Map<string, PolicyVerification>();
  const trace = { queries: [] as string[], pagesFetched: 0, provider: null as string | null };
  if (!claims.length || !webVerifyEnabled()) {
    return { results, web: EMPTY_OUTCOME, trace };
  }


  const maxPages = Math.min(Math.max(options.maxPages ?? (Number(process.env.WEB_VERIFY_MAX_PAGES) || 3), 1), 5);
  const totalTimeoutMs = Math.min(Math.max(options.totalTimeoutMs ?? (Number(process.env.WEB_VERIFY_TIMEOUT_MS) || 6000), 1500), 15000);
  const deadline = Date.now() + totalTimeoutMs;
  const scoped = claims.slice(0, 2);
  const keyOf = (claim: VerifyClaimInput) => JSON.stringify([options.serviceType, claim.policyId, claim.text, options.region, options.year]);
  const pending = scoped.filter(claim => {
    const entry = cache.get(keyOf(claim));
    return !entry || Date.now() - entry.at >= VERIFY_CACHE_TTL;
  });
  const pages: FetchedPage[] = [];
  let limited: WebSearchOutcome | null = null;

  for (const [index, claim] of pending.entries()) {
    if (Date.now() > deadline) break;
    if (pages.length >= maxPages) break;
    // 一条查询已经抓到可用官方页时不再追加检索：同一事项的第二个标题只会带来重复页面，
    // 却要多花一次额度与 2 秒预算。
    if (index > 0 && pages.length > 0) break;

    const topic = (claim.title ?? claim.text).replace(/\s+/g, " ").slice(0, 30);
    const query = [topic, options.region ?? "", options.year ?? ""].filter(Boolean).join(" ");
    trace.queries.push(query.slice(0, 80));
    const searched = await searchWithinBudget(query, deadline, options.taskId);
    trace.provider = searched.provider ?? trace.provider;
    if (searched.limited && !searched.used) {
      limited = searched;
      break;
    }
    const official = rankHits(
      searched.results.filter((item) => isOfficialUrl(item.url)),
      options.region,
      claim,
    );
    for (const hit of official) {
      if (pages.length >= maxPages || Date.now() > deadline - 800) break;
      if (pages.some((page) => page.url === hit.url)) continue;
      const page = await fetchOfficialPage(hit.url, Math.min(3500, deadline - Date.now()));
      if (page) {
        pages.push(page);
        trace.pagesFetched += 1;
      }
    }
  }

  const summary: VerificationSummary = { checked: 0, consistent: 0, conflicting: 0, unverified: 0, note: "" };

  for (const claim of scoped) {
    const cached = cache.get(keyOf(claim));
    if (cached && Date.now() - cached.at < VERIFY_CACHE_TTL) {
      results.set(claim.id, cached.value);
      tagSummary(summary, cached.value.verdict);
      continue;
    }
    const terms = claimTerms(claim.text);
    const passages = pages.flatMap(page => pickSnippets(page.text, terms, 2).map(snippet => ({ page, snippet })));
    const comparison = compareClaim(claim.text, passages.map(p => p.snippet));
    const source = passages.find(p => p.snippet === comparison.snippet)?.page;
    const verification: PolicyVerification = {
      claim: claim.text.slice(0, 300),
      verdict: comparison.verdict,
      confidence: comparison.confidence,
      provider: trace.provider,
      note: pages.length ? comparison.note : "本次没有取到可用于对照的官方页面。",
      checkedAt: new Date().toISOString(),
      sources: comparison.snippet
        ? [{
            title: (source?.title ?? "官方原文").slice(0, 120),
            url: source?.url ?? "",
            snippet: comparison.snippet.slice(0, 240),
            retrievedAt: source?.retrievedAt ?? new Date().toISOString(),
          }].filter((item) => item.url)
        : [],
    };
    results.set(claim.id, verification);
    tagSummary(summary, verification.verdict);
    if (cache.size >= 300) cache.delete(cache.keys().next().value!);
    if (source && claim.policyId && verification.verdict !== "unverified") cache.set(keyOf(claim), { at: Date.now(), value: verification });

    if (claim.policyId) {
      recordVerificationRow({
        taskId: options.taskId,
        policyId: claim.policyId,
        claim: verification.claim,
        verdict: verification.verdict,
        confidence: verification.confidence,
        provider: verification.provider,
        note: verification.note,
        sources: verification.sources,
        checkedAt: verification.checkedAt,
      });
      if (verification.verdict !== "unverified") {
        markPolicyVerified(claim.policyId, verification.verdict, verification.sources[0]?.url ?? null, verification.checkedAt);
      }
    }

    // L3 回流：官网出现了本地没有的可用段落，先落草稿，人工审核后再入库。
    const usable = verification.verdict === "conflicting" || (!options.regionCovered && verification.verdict === "consistent");
    if (usable && claim.policyId && verification.sources[0]) {
      savePolicyDraft({
        id: `draft_${randomUUID()}`,
        policyId: claim.policyId ?? null,
        title: claim.title ?? verification.claim.slice(0, 80),
        serviceType: options.serviceType,
        region: options.region?.trim() || "全国",
        quote: verification.sources[0].snippet,
        sourceUrl: verification.sources[0].url,
        claim: verification.claim,
        verdict: verification.verdict,
        confidence: verification.confidence,
        createdAt: verification.checkedAt,
      });
    }
  }

  // 被频次限制或额度挡住时直接返回，不生成“已核验 0 条”这种既没用又容易被误读的结论。
  if (limited && !pages.length) {
    return {
      results,
      web: {
        used: false,
        provider: limited.provider,
        results: [],
        note: limited.note,
        limited: limited.limited,
      },
      trace,
    };
  }

  // 面向用户的结论文案：只说核对上了什么，不把“这次没抓到页面”写成负面结论，
  // 也不宣称“已全部核验”，避免用户误以为官方已确认。
  const checkedPages = [...results.values()].flatMap(r => r.sources);
  summary.note = !pages.length && !checkedPages.length
    ? "本次没能在官网找到可直接对照的页面，结论依据本地政策库整理；正式办理前请向当地窗口确认。"
    : summary.consistent || summary.conflicting
      ? `已与官网原文对照 ${summary.checked} 条：一致 ${summary.consistent} 条，不一致 ${summary.conflicting} 条。`
      : "官网页面没有可直接对照的表述，结论仍依据本地政策库整理。";

  const web: WebSearchOutcome = {
    used: pages.length > 0 || checkedPages.length > 0,
    provider: trace.provider ?? [...results.values()][0]?.provider ?? null,
    results: Array.from(new Map(checkedPages.map(item => [item.url, item])).values()),
    note: summary.note,
    verification: summary,
  };
  return { results, web, trace };
}

function tagSummary(summary: VerificationSummary, verdict: VerificationVerdict) {
  summary.checked += 1;
  if (verdict === "consistent") summary.consistent += 1;
  else if (verdict === "conflicting") summary.conflicting += 1;
  else summary.unverified += 1;
}

/** 把证据条目转成待核验事实：标题 + 摘要，是模型真正会引用到的部分。 */
export function evidenceToClaims(evidence: PolicyEvidence[]): VerifyClaimInput[] {
  return evidence.map((item) => ({
    id: item.policyId,
    policyId: item.policyId,
    title: item.title,
    text: `${item.title}：${item.quote}`.slice(0, 300),
  }));
}

/** web_verify：模型可主动调用的核验工具（例如用户追问“官网是不是改了”）。 */
export const webVerifySkill: SkillDefinition = {
  name: "web_verify",
  description:
    "拿若干条事实去官方网站核验，返回每条事实的一致/冲突/无法核验结论与官方原文摘录。仅在需要核对地方标准、或用户要求核实官网原文时调用；不能替代本地政策库作为依据。",
  tier: "web",
  timeoutMs: 8000,
  parameters: z.object({
    claims: z.array(z.string().trim().min(4).max(300)).min(1).max(3),
    region: z.string().trim().max(100).optional(),
    serviceType: SERVICE_TYPE.optional(),
    year: z.string().regex(/^\d{4}$/).optional(),
  }),
  jsonSchema: {
    type: "object",
    properties: {
      claims: { type: "array", items: { type: "string" }, description: "要核验的事实，每条一句话，最多 3 条" },
      region: { type: "string", description: "核验地区，例如：河南省周口市" },
      serviceType: { type: "string", enum: ["medical_insurance", "student_aid", "elderly_disability_service"] },
      year: { type: "string", description: "办理年份" },
    },
    required: ["claims"],
  },
  async execute(context, raw) {
    if (!context.webAllowed) return fail("WEB_DISABLED", "本次未启用联网核验。", false);
    const parsed = parseArgs(webVerifySkill.parameters, raw);
    if (!parsed.ok) return fail("INVALID_ARGUMENT", parsed.message, true);
    const args = parsed.value as { claims: string[]; region?: string; serviceType?: string; year?: string };
    const outcome = await verifyClaims(
      args.claims.map((text, index) => ({ id: `claim_${index}`, text })),
      {
        taskId: context.taskId,
        region: context.region ?? args.region,
        year: context.year ?? args.year,
        serviceType: context.serviceType || args.serviceType || "unknown",
        maxPages: 2,
        totalTimeoutMs: Math.min(6000, Math.max(1500, context.deadlineAt - Date.now())),
      },
    );
    return ok(
      {
        verdicts: Array.from(outcome.results.entries()).map(([id, verification]) => ({
          id,
          verdict: verification.verdict,
          confidence: verification.confidence,
          note: verification.note,
          sources: verification.sources,
        })),
        summary: outcome.web.verification ?? null,
        note: "联网结果只作核验线索，不得覆盖本地条目；冲突时需提示用户以官网为准并请求人工确认。",
      },
      { source: "web", citeIds: [] },
    );
  },
};
