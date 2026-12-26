import { searchPoliciesWithCoverage } from "@/lib/rag/retriever";
import type { Guidance, PreparedEvidence } from "./guidance";
import { executeSkill } from "@/lib/skills";
import type { PolicyCoverage, PolicyEvidence, PolicySearchResult } from "@/lib/rag/types";
import type { SkillContext, SkillTraceEntry } from "@/lib/skills/types";
import { webVerifyEnabled } from "@/lib/skills/web-verify";

export type AgentWorkflowStep = {
  id: "understand" | "coverage" | "retrieve" | "verify" | "compose";
  label: string;
  status: "pending" | "running" | "done" | "skipped" | "failed";
  detail?: string;
};

export type AgentResearchResult = {
  evidence: PolicyEvidence[];
  coverage: PolicyCoverage;
  retrieval: PolicySearchResult["retrieval"];
  trace: {
    mode: "agent";
    rounds: number;
    toolCalls: number;
    skills: string[];
    aborted: string | null;
    workflow: AgentWorkflowStep[];
    durationMs: number;
  };
};

function emptyCoverage(serviceType: string, region?: string): PolicyCoverage {
  return {
    region: region ?? null,
    serviceType,
    localCount: 0,
    nationalCount: 0,
    covered: false,
    gaps: [],
  };
}

/**
 * 即使没有支持 function calling 的模型，也保留一条真实、可观测的 Agent 工作流：
 * 理解 → 覆盖率判断 → 混合检索 → 交给核验层 → 组织答案。
 *
 * 这里使用与模型工具相同的 SkillDefinition，避免“演示 trace”和实际业务路径分叉。
 */
export async function runResearchAgent(input: {
  message: string;
  serviceType: string;
  region?: string;
  year?: string;
  taskId: string;
  webAllowed?: boolean;
  onProgress?: (label: string) => void;
}): Promise<AgentResearchResult> {
  const started = Date.now();
  input.onProgress?.("正在确认政策适用范围");
  const workflow: AgentWorkflowStep[] = [
    { id: "understand", label: "理解诉求与身份", status: "done", detail: [input.region, input.year && `${input.year} 年`].filter(Boolean).join(" · ") || "按已说明的事项检索" },
    { id: "coverage", label: "判断政策覆盖", status: "running" },
    { id: "retrieve", label: "混合检索政策", status: "pending" },
    { id: "verify", label: "核对官方原文", status: input.webAllowed && webVerifyEnabled() ? "pending" : "skipped" },
    { id: "compose", label: "生成办理方案", status: "pending" },
  ];
  const context: SkillContext = {
    taskId: input.taskId,
    serviceType: input.serviceType,
    region: input.region,
    year: input.year,
    asOf: input.year ? new Date(`${input.year}-12-31`) : new Date(),
    webAllowed: Boolean(input.webAllowed && webVerifyEnabled()),
    deadlineAt: Date.now() + (Number(process.env.AGENT_DEADLINE_MS) || 12000),
    trace: [],
  };

  const coverageResult = await executeSkill("policy_coverage", {
    region: input.region,
    serviceType: input.serviceType,
    year: input.year,
  }, context);
  let coverage = emptyCoverage(input.serviceType, input.region);
  if (coverageResult.ok && coverageResult.data && typeof coverageResult.data === "object") {
    coverage = coverageResult.data as PolicyCoverage;
    workflow[1] = {
      ...workflow[1],
      status: "done",
      detail: coverage.covered ? "本地库已有地区条目。" : "本地库缺少专门地区条目，将保留官方核验提示。",
    };
  } else {
    workflow[1] = { ...workflow[1], status: "failed", detail: "覆盖率判断失败，按保守口径继续。" };
  }

  input.onProgress?.(coverage.covered ? "已找到地区条目，正在检索相关政策" : "正在核对全国政策与适用范围");
  const query = input.message.length > 120 ? `${input.message.slice(0, 55)} ${input.message.slice(-64)}` : input.message;
  const searchResult = await executeSkill("policy_search", {
    query,
    region: input.region,
    serviceType: input.serviceType,
    year: input.year,
    limit: 8,
  }, context);
  let evidence: PolicyEvidence[] = [];
  let retrieval: PolicySearchResult["retrieval"] = { vector: false, rerank: false, indexSize: 0 };
  if (searchResult.ok && searchResult.data && typeof searchResult.data === "object") {
    const data = searchResult.data as {
      hits?: PolicyEvidence[];
      coverage?: PolicyCoverage;
      retrieval?: PolicySearchResult["retrieval"];
    };
    evidence = Array.isArray(data.hits) ? data.hits : [];
    coverage = data.coverage ?? coverage;
    retrieval = data.retrieval ?? retrieval;
    workflow[2] = {
      ...workflow[2],
      status: "done",
      detail: evidence.length
        ? `命中 ${evidence.length} 条政策${retrieval.vector ? "，已融合向量召回" : ""}${retrieval.rerank ? "，已完成语义重排" : ""}。`
        : "没有命中直接条目，保留缺口说明。",
    };
  } else {
    const local = await searchPoliciesWithCoverage(input.message, context, { mode: "keyword", limit: 8 });
    evidence = local.items;
    coverage = local.coverage;
    workflow[2] = { ...workflow[2], status: evidence.length ? "done" : "failed", detail: `已改用本站关键词检索，找到 ${evidence.length} 条。` };
  }

  if (!evidence.length) {
    workflow[3].status = "skipped";
    workflow[4] = { ...workflow[4], status: "skipped", detail: "缺少适用依据，未生成方案。" };
  }

  const trace: SkillTraceEntry[] = context.trace;
  return {
    evidence,
    coverage,
    retrieval,
    trace: {
      mode: "agent",
      rounds: 1,
      toolCalls: trace.length,
      skills: Array.from(new Set(trace.map((item) => item.name))),
      aborted: trace.some((item) => !item.ok) ? "skill_failure" : null,
      workflow,
      durationMs: Date.now() - started,
    },
  };
}

/** 只汇总真实执行结果。找到搜索链接、读到网页和条款一致是三种不同状态。 */
export function finishResearch(research: AgentResearchResult, prepared: PreparedEvidence, guidance: Guidance, started: number) {
  const { web, tools } = prepared;
  const verification = web.verification;
  const checked = verification ? verification.consistent + verification.conflicting : 0;
  const trace = guidance.agentTrace;
  const workflow = research.trace.workflow;
  workflow[3] = {
    ...workflow[3],
    status: checked ? "done" : verification || web.limited ? "failed" : "skipped",
    detail: verification?.note ?? (web.limited ? web.note ?? "检索受限" : "可前往官网查阅原文，办理前请以官方发布为准。"),
  };
  if (web.school) {
    const excerpts = web.school.results.filter(item => item.snippet).length;
    workflow[3].detail += ` 校方线索 ${web.school.results.length} 条，读到 ${excerpts} 条正文摘录。`;
  }
  workflow[4] = {
    ...workflow[4], status: "done",
    label: guidance.questions.length ? "整理待确认问题" : "生成办理方案",
    detail: guidance.questions.length ? "等您确认后再整理办理顺序。" : `已整理 ${guidance.steps.length} 步，请核对适用范围。`,
  };
  if (!guidance.questions.length && !guidance.steps.length) workflow[4] = { ...workflow[4], status: "skipped", detail: "未找到适用依据，未生成方案。" };
  guidance.agentTrace = {
    mode: trace.mode === "tools" ? "tools" : "agent",
    aborted: trace.aborted ?? research.trace.aborted ?? tools.find(t => !t.ok)?.error ?? null,
    rounds: trace.rounds + research.trace.rounds,
    toolCalls: trace.toolCalls + research.trace.toolCalls + tools.length,
    skills: Array.from(new Set([...research.trace.skills, ...tools.map(t => t.name), ...trace.skills])),
    workflow, durationMs: Date.now() - started,
  };
}
