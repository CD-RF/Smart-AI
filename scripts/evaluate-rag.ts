import fs from "node:fs";
import path from "node:path";
import { searchPolicies, searchPoliciesWithCoverage } from "../lib/rag/retriever";
import type { RetrievalMode } from "../lib/rag/types";
import { createDemoTask } from "../lib/demo-data";
import { runChatFlow } from "../lib/chat-flow";
import { loadLocalEnv } from "./env";
import { createHash, randomUUID } from "node:crypto";
import { countPolicyVectors, listPolicies } from "../lib/store";

type Case = {
  id: string;
  question: string;
  region: string;
  serviceType: string;
  year: number;
  expect: {
    nonEmpty?: boolean;
    empty?: boolean;
    serviceType?: string;
    allServiceType?: string;
    regionIn?: string[];
    allRegion?: string;
    titleIncludes?: string;
  };
};

const cases = JSON.parse(fs.readFileSync(path.join(process.cwd(), "tests/evaluation/cases.json"), "utf8")) as Case[];

const gold: Record<string, string[]> = {
  Q1: ["beijing-medical-2026-01"],
  Q2: ["shanghai-medical-2026-01"],
  Q3: ["national-medical-2026-05"],
  Q4: ["national-medical-2026-03"],
  Q5: ["national-student-aid-2026-04"],
  Q6: ["national-student-aid-2026-05"],
  Q7: ["shanghai-elderly-2026-01", "national-elderly-2026-01"],
  Q8: ["national-elderly-2026-03"],
  Q10: ["web-ed0aa116d3a9"],
  Q11: [],
};

async function compare() {
  const cloud = process.argv.includes("--cloud");
  if (cloud) loadLocalEnv();
  if (!cloud || process.argv.includes("--rules")) {
    process.env.DEEPSEEK_API_KEY = "";
    process.env.DEEPSEEK_BASE_URL = "";
  }
  process.env.WEB_SEARCH_DISABLED = "true";
  process.env.SMART_AI_DB_PATH ||= ":memory:";
  const owner = randomUUID();
  const modes: RetrievalMode[] = ["keyword", "vector", "rerank"];
  async function runCase(mode: RetrievalMode, item: Case) {
    const expected = gold[item.id];
    const start = performance.now();
    const found = await searchPoliciesWithCoverage(item.question, {
      region: item.region, serviceType: item.serviceType, asOf: new Date(`${item.year}-12-31`),
    }, { mode: cloud ? mode : "keyword" });
    const retrievalMs = Math.round(performance.now() - start);
    const task = createDemoTask({ message: item.question, region: item.region, year: String(item.year) }, owner);
    const answer = await runChatFlow({
      owner, body: { taskId: task.id, region: item.region, year: String(item.year) },
      evaluation: { retrieve: async () => found.items },
    });
    const guidance = answer.ok ? answer.task.guidance : null;
    return {
      id: item.id, mode, expected, retrieval: found.retrieval,
      usable: mode === "keyword" || (cloud && (!found.items.length ||
        (found.retrieval.vector && (mode !== "rerank" || found.retrieval.rerank)))),
      top3: found.items.slice(0, 3).map(({ policyId }) => policyId),
      hit: expected.length ? found.items.slice(0, 3).some(({ policyId }) => expected.includes(policyId)) : null,
      correctRefusal: expected.length ? null : answer.ok && !guidance && answer.task.evidence.length === 0,
      retrievalMs, totalMs: Math.round(performance.now() - start),
      answer: answer.ok ? answer.message : answer.error,
      generationSource: guidance?.generatedBy ?? null,
      claims: guidance?.claims ?? [], steps: guidance?.steps ?? [], materials: guidance?.materials ?? [],
      sources: found.items.map(({ policyId, sourceUrl, quote }) => ({ policyId, sourceUrl, quote })),
    };
  }
  const runs: Awaited<ReturnType<typeof runCase>>[] = [];
  for (const mode of modes) {
    for (const item of cases.filter(({ id }) => id in gold)) {
      runs.push(await runCase(mode, item));
    }
  }
  const policies = listPolicies().sort((a, b) => a.policyId.localeCompare(b.policyId));
  const snapshot = createHash("sha256").update(JSON.stringify(policies)).digest("hex");
  function median(values: number[]) {
    values.sort((a, b) => a - b);
    return values.length ? (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2 : null;
  }
  const summary = modes.map((mode) => {
    const rows = runs.filter((row) => row.mode === mode && row.usable);
    return {
      mode, usable: rows.length, degraded: runs.filter((row) => row.mode === mode && !row.usable).map(({ id }) => id),
      hitsAt3: [rows.filter((row) => row.hit === true).length, rows.filter((row) => row.hit !== null).length],
      correctRefusals: [rows.filter((row) => row.correctRefusal === true).length, rows.filter((row) => row.correctRefusal !== null).length],
      medianRetrievalMs: median(rows.map((row) => row.retrievalMs)),
      medianTotalMs: median(rows.map((row) => row.totalMs)),
    };
  });
  console.log(JSON.stringify({
    snapshot, policyCount: policies.length, vectorCount: countPolicyVectors(), summary,
    supportRate: null, reviewNote: "逐条核对输出主张与官网原文后再填写支持率；引用 ID 命中不等于内容受支持。",
    ...(process.argv.includes("--details") ? { runs } : {}),
  }, null, 2));
}

async function run() {
  const rows = [];
  for (const item of cases) {
    const result = await searchPolicies(item.question, {
      region: item.region,
      serviceType: item.serviceType,
      asOf: new Date(`${item.year}-12-31`),
    });
    const reasons: string[] = [];
    if (item.expect.nonEmpty && result.length === 0) reasons.push("expected non-empty");
    if (item.expect.empty && result.length > 0) reasons.push("expected empty");
    if (item.expect.serviceType && result[0]?.serviceType !== item.expect.serviceType) reasons.push("wrong service type");
    if (item.expect.allServiceType && result.some((entry) => entry.serviceType !== item.expect.allServiceType)) reasons.push("mixed service type");
    if (item.expect.regionIn && result.length && !result.every((entry) => item.expect.regionIn?.includes(entry.region ?? ""))) reasons.push("unexpected region");
    if (item.expect.allRegion && result.some((entry) => entry.region !== item.expect.allRegion)) reasons.push("expected national only");
    if (item.expect.titleIncludes && !result.some((entry) => entry.title.includes(item.expect.titleIncludes!))) reasons.push(`missing title keyword: ${item.expect.titleIncludes}`);
    rows.push({ ...item, result, pass: reasons.length === 0, reasons });
    console.log(`${reasons.length === 0 ? "PASS" : "FAIL"} ${item.id} ${item.question} -> ${result.map((entry) => entry.title).slice(0, 2).join(" / ") || "（空）"}`);
  }

  const passed = rows.filter((row) => row.pass).length;
  const report = [
    "# RAG 评测报告",
    "",
    `- 评测时间：${new Date().toISOString()}`,
    `- 用例数：${rows.length}`,
    `- 通过：${passed}`,
    `- 通过率：${Math.round((passed / rows.length) * 100)}%`,
    "",
    "| 用例 | 问题 | 地区 | 事项 | 返回条数 | 结果 |",
    "|---|---|---|---|---|---|",
    ...rows.map((row) => `| ${row.id} | ${row.question} | ${row.region} | ${row.serviceType} | ${row.result.length} | ${row.pass ? "通过" : `失败：${row.reasons.join("；")}`} |`),
    "",
    "> 评测只验证检索边界（事项、地区、时间、拒答），不代表政策原文的法律正确性；正式上线前需由业务人员复核政策库。",
    "",
  ].join("\n");
  // 结果直接打到 stdout，不落文件：仓库只保留代码与 README。
  console.log(report);
  console.log(`RESULT ${passed}/${rows.length}`);
  if (passed !== rows.length) process.exit(1);
}

(process.argv.includes("--compare") ? compare() : run()).catch((error) => {
  console.error(error);
  process.exit(1);
});
