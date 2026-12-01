import { policyCoverageSkill, policyGetSkill, policySearchSkill } from "./policy";
import { webVerifySkill } from "./web-verify";
import { fail, type SkillContext, type SkillDefinition, type SkillTraceEntry } from "./types";

export type ToolSchema = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

/** 注册表：新增能力只需在这里加一行，Agent 循环与提示词自动可见。 */
export const SKILLS: SkillDefinition[] = [
  policySearchSkill,
  policyGetSkill,
  policyCoverageSkill,
  webVerifySkill,
];

export function findSkill(name: string): SkillDefinition | undefined {
  return SKILLS.find((skill) => skill.name === name);
}

export function toolSchemas(context?: Pick<SkillContext, "webAllowed">): ToolSchema[] {
  return SKILLS.filter((skill) => skill.tier === "local" || (context?.webAllowed ?? true)).map((skill) => ({
    type: "function" as const,
    function: { name: skill.name, description: skill.description, parameters: skill.jsonSchema },
  }));
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("SKILL_TIMEOUT")), Math.max(300, timeoutMs));
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

function countHits(data: unknown): number {
  if (!data || typeof data !== "object") return 0;
  const record = data as Record<string, unknown>;
  if (Array.isArray(record.hits)) return record.hits.length;
  if (Array.isArray(record.verdicts)) return record.verdicts.length;
  return 0;
}

function safeTraceArgs(raw: unknown): Record<string, unknown> {
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : { raw: raw.slice(0, 120) };
    } catch {
      return { raw: raw.slice(0, 120) };
    }
  }
  return raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
}

/**
 * 统一执行入口：超时、预算、trace 都收在这里，
 * 让 Agent 循环只关心“调用 → 回填”，业务失败以 tool error 形式交给模型自己处理。
 */
export async function executeSkill(name: string, rawArgs: unknown, context: SkillContext) {
  const started = Date.now();
  const skill = findSkill(name);
  const push = (entry: Omit<SkillTraceEntry, "name" | "args" | "latencyMs">) => {
    context.trace.push({ name, args: safeTraceArgs(rawArgs), latencyMs: Date.now() - started, ...entry });
  };

  if (!skill) {
    push({ ok: false, hits: 0, error: "UNKNOWN_SKILL" });
    return fail("UNKNOWN_SKILL", `没有名为 ${name} 的工具。可用工具：${SKILLS.map((item) => item.name).join("、")}。`, true);
  }
  if (skill.tier === "web" && !context.webAllowed) {
    push({ ok: false, hits: 0, error: "WEB_DISABLED" });
    return fail("WEB_DISABLED", "本次未启用联网核验，只能使用本地政策库。", false);
  }
  if (Date.now() > context.deadlineAt) {
    push({ ok: false, hits: 0, error: "DEADLINE" });
    return fail("DEADLINE", "本次办理的检索时间已用完，请直接基于已有结果作答。", false);
  }

  try {
    const result = await withTimeout(skill.execute(context, rawArgs as Record<string, unknown>), skill.timeoutMs);
    if (result.ok) push({ ok: true, hits: countHits(result.data) });
    else push({ ok: false, hits: 0, error: result.error.code });
    return result;
  } catch (error) {
    const timeout = error instanceof Error && error.message === "SKILL_TIMEOUT";
    push({ ok: false, hits: 0, error: timeout ? "TIMEOUT" : "SKILL_ERROR" });
    return fail(
      timeout ? "TIMEOUT" : "SKILL_ERROR",
      timeout ? `${name} 超时，请换一种更具体的检索方式，或直接基于已有结果作答。` : `${name} 执行失败，可重试一次。`,
      true,
    );
  }
}
