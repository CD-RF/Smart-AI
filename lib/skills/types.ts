import { z } from "zod";

/**
 * Skill 契约：本地政策库与联网核验都以同一套“可调用工具”暴露给模型。
 *
 * - 参数同时提供 Zod（服务端校验）与 JSON Schema（给模型看），两者写在同一处，漂移一眼可见；
 * - 结果必须是结构化引用（policyId + 原文），不接受自由文本，便于服务端做白名单校验；
 * - tier=web 的工具受联网开关与总预算约束。
 */
export type SkillTier = "local" | "web";

export type SkillTraceEntry = {
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  latencyMs: number;
  hits: number;
  error?: string;
};

export type SkillContext = {
  taskId: string;
  serviceType: string;
  region?: string;
  year?: string;
  asOf: Date;
  /** 本次办理是否允许联网核验（环境开关 + 触发条件共同决定）。 */
  webAllowed: boolean;
  deadlineAt: number;
  trace: SkillTraceEntry[];
  schoolQuery?: string;
};

export type SkillMeta = {
  source: string;
  cached: boolean;
  latencyMs: number;
  citeIds: string[];
};

export type SkillOk = { ok: true; data: unknown; meta: SkillMeta };
export type SkillFail = { ok: false; error: { code: string; message: string; retryable: boolean } };
export type SkillOutcome = SkillOk | SkillFail;

export type SkillDefinition = {
  name: string;
  description: string;
  tier: SkillTier;
  timeoutMs: number;
  parameters: z.ZodType;
  jsonSchema: Record<string, unknown>;
  execute: (context: SkillContext, args: Record<string, unknown>) => Promise<SkillResult>;
};

export type SkillResult = SkillOutcome;

export function ok(data: unknown, meta: Partial<SkillMeta> = {}): SkillResult {
  return {
    ok: true,
    data,
    meta: { source: meta.source ?? "local", cached: meta.cached ?? false, latencyMs: meta.latencyMs ?? 0, citeIds: meta.citeIds ?? [] },
  };
}

export function fail(code: string, message: string, retryable = false): SkillResult {
  return { ok: false, error: { code, message, retryable } };
}

/** 模型可能给出字符串化的参数或多余字段，这里统一收口。 */
export function parseArgs<T>(schema: z.ZodType<T>, raw: unknown): { ok: true; value: T } | { ok: false; message: string } {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return { ok: false, message: "参数不是合法 JSON。" };
    }
  }
  const parsed = schema.safeParse(value ?? {});
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues.map((issue) => `${issue.path.join(".") || "参数"}：${issue.message}`).join("；").slice(0, 300) };
  }
  return { ok: true, value: parsed.data };
}
