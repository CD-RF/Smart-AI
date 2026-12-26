import { inferAidLookup } from "@/lib/student-aid/lookup";
import { inferServiceType, resolveContext } from "@/lib/consultation";
import type { PolicyEvidence } from "@/lib/rag/types";
import type { DeepSeekAnalysis } from "@/lib/ai/deepseek";
import type { AgentTrace, Guidance } from "@/lib/ai/guidance";
import { maskSensitiveText } from "@/lib/security/pii";
import { randomUUID } from "node:crypto";
import { deleteTask, findTask, purgeExpiredTasks, saveTask, type StoredTask } from "@/lib/store";

export { inferServiceType };

export type DemoTask = {
  id: string;
  message: string;
  serviceType: "medical_insurance" | "student_aid" | "elderly_disability_service" | "unknown";
  title: string;
  status: "CLARIFYING" | "RETRIEVING" | "CHECKING_DOCUMENTS" | "WAITING_CONFIRMATION" | "COMPLETED";
  riskLevel: "LOW" | "MEDIUM" | "HIGH";
  missingFields: string[];
  knownFacts: string[];
  evidence: PolicyEvidence[];
  plan: string[];
  createdAt: string;
  userConfirmed?: boolean;
  /** 用户逐条确认过的提示，用于生成《办理前自查告知书》。 */
  acknowledgedRisks?: string[];
  confirmedAt?: string;
  region?: string;
  year?: string;
  analysisSource?: "deepseek" | "dashscope" | "rules";
  aiSummary?: string;
  aidLookup?: ReturnType<typeof inferAidLookup>;
  guidance?: Guidance | null;
  agentTrace?: AgentTrace | null;
};

function toTask(row: StoredTask): DemoTask {
  return {
    id: row.id,
    message: row.message,
    aidLookup: row.serviceType === "student_aid" ? inferAidLookup(row.message) : null,
    serviceType: row.serviceType as DemoTask["serviceType"],
    title: row.title,
    status: row.status as DemoTask["status"],
    riskLevel: row.riskLevel as DemoTask["riskLevel"],
    missingFields: row.missingFields,
    knownFacts: row.knownFacts,
    evidence: row.evidence,
    plan: row.plan,
    createdAt: row.createdAt,
    userConfirmed: row.userConfirmed,
    acknowledgedRisks: row.acknowledgedRisks,
    confirmedAt: row.confirmedAt ?? undefined,
    region: row.region ?? undefined,
    year: row.year ?? undefined,
    analysisSource: row.analysisSource,
    aiSummary: row.aiSummary ?? undefined,
    guidance: row.guidance ?? null,
    agentTrace: parseTrace(row.agentTrace),
  };
}

function parseTrace(value: string | null): AgentTrace | null {
  if (!value) return null;
  try {
    return JSON.parse(value) as AgentTrace;
  } catch {
    return null;
  }
}

export function riskForServiceType(serviceType: DemoTask["serviceType"]): DemoTask["riskLevel"] {
  if (serviceType === "medical_insurance" || serviceType === "elderly_disability_service") return "HIGH";
  return "MEDIUM";
}

export function createDemoTask(
  input: { message: string; region?: string; year?: string; serviceType?: DemoTask["serviceType"] },
  owner?: string,
  analysis?: DeepSeekAnalysis,
  analysisSource: "deepseek" | "dashscope" | "rules" = analysis ? "deepseek" : "rules",
): DemoTask {
  purgeExpiredTasks();
  const id = `demo_${randomUUID()}`;
  const safeMessage = maskSensitiveText(input.message);
  // 用户从某个模块进入时，事项类型以入口为准，确保检索走对应的政策库。
  const inferred = inferServiceType(safeMessage);
  const serviceType = input.serviceType ?? (inferred === "unknown" ? analysis?.serviceType ?? inferred : inferred);
  const regionHint = input.region ? maskSensitiveText(input.region) : undefined;
  const { missingFields, region, year } = resolveContext(serviceType, safeMessage, regionHint, input.year);
  const knownFacts = analysis?.knownFacts?.length ? analysis.knownFacts.slice(0, 6).map(maskSensitiveText) : [safeMessage];
  const task: DemoTask = {
    id,
    message: safeMessage,
    aidLookup: serviceType === "student_aid" ? inferAidLookup(safeMessage) : null,
    serviceType,
    title: serviceType === "medical_insurance" ? "居民医保办理咨询" : serviceType === "student_aid" ? "高校学生资助咨询" : serviceType === "elderly_disability_service" ? "老年与残障服务咨询" : "请补充办理事项",
    status: missingFields.length ? "CLARIFYING" : "RETRIEVING",
    riskLevel: riskForServiceType(serviceType),
    missingFields,
    knownFacts,
    evidence: [],
    plan: [],
    createdAt: new Date().toISOString(),
    userConfirmed: false,
    acknowledgedRisks: [],
    confirmedAt: undefined,
    region,
    year,
    analysisSource,
    aiSummary: analysis?.summary ? maskSensitiveText(analysis.summary) : undefined,
    guidance: null,
  };
  saveTask({ ...toStored(task, owner ?? null) });
  return task;
}

function toStored(task: DemoTask, owner: string | null): StoredTask {
  return {
    id: task.id,
    owner,
    message: task.message,
    serviceType: task.serviceType,
    title: task.title,
    status: task.status,
    riskLevel: task.riskLevel,
    missingFields: task.missingFields,
    knownFacts: task.knownFacts,
    evidence: task.evidence,
    plan: task.plan,
    createdAt: task.createdAt,
    userConfirmed: task.userConfirmed ?? false,
    acknowledgedRisks: task.acknowledgedRisks ?? [],
    confirmedAt: task.confirmedAt ?? null,
    region: task.region ?? null,
    year: task.year ?? null,
    analysisSource: task.analysisSource ?? "rules",
    aiSummary: task.aiSummary ?? null,
    guidance: task.guidance ?? null,
    agentTrace: task.agentTrace ? JSON.stringify(task.agentTrace) : null,
  };
}

export function getDemoTask(id: string) {
  purgeExpiredTasks();
  const row = findTask(id);
  if (!row) return undefined;
  if (Date.now() - Date.parse(row.createdAt) >= 86400000) {
    deleteTask(id);
    return undefined;
  }
  return toTask(row);
}

export function ownedTask(id: string, owner: string | undefined) {
  if (!owner) return undefined;
  const task = getDemoTask(id);
  const row = findTask(id);
  return task && row?.owner === owner ? task : undefined;
}

export function updateDemoTask(id: string, patch: Partial<DemoTask>) {
  const current = getDemoTask(id);
  if (!current) return undefined;
  const row = findTask(id);
  const next: DemoTask = { ...current, ...patch };
  next.aidLookup = next.serviceType === "student_aid" ? inferAidLookup(next.message) : null;
  saveTask(toStored(next, row?.owner ?? null));
  return next;
}
