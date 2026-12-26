import { extractJson, requestChat, type ChatMessage, type ChatToolCall } from "@/lib/ai/deepseek";
import { executeSkill, toolSchemas } from "@/lib/skills";
import type { SkillContext } from "@/lib/skills/types";

export type ToolLoopResult = {
  json: unknown | null;
  rounds: number;
  toolCalls: number;
  /** 非空表示循环提前中止，调用方据此回退到单轮/规则路径。 */
  aborted: string | null;
};

const DEFAULT_MAX_ROUNDS = Number(process.env.AGENT_MAX_ROUNDS) || 4;
const DEFAULT_MAX_CALLS = Number(process.env.AGENT_MAX_TOOL_CALLS) || 6;
const DEFAULT_DEADLINE = Number(process.env.AGENT_DEADLINE_MS) || 12000;

function clipToolResult(value: unknown, max = 3600): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > max ? `${text.slice(0, max)}…(已截断)` : text;
}

/**
 * 工具调用循环：模型自己决定查什么、查几次，服务端只负责预算与回填。
 *
 * 任何一步失败都不抛错：要么把错误作为 tool 结果交回模型，要么中止循环让上层走
 * 单轮预检索或规则兜底——办理流程不能因为检索器抽风而中断。
 */
export async function runToolLoop(input: {
  system: string;
  user: string;
  context: SkillContext;
  maxTokens?: number;
  temperature?: number;
  maxRounds?: number;
  maxCalls?: number;
  deadlineMs?: number;
}): Promise<ToolLoopResult> {
  const maxRounds = input.maxRounds ?? DEFAULT_MAX_ROUNDS;
  const maxCalls = input.maxCalls ?? DEFAULT_MAX_CALLS;
  const deadlineAt = Math.min(input.context.deadlineAt, Date.now() + (input.deadlineMs ?? DEFAULT_DEADLINE));
  const tools = toolSchemas({ webAllowed: input.context.webAllowed });
  const messages: ChatMessage[] = [
    { role: "system", content: input.system },
    { role: "user", content: input.user },
  ];

  let rounds = 0;
  let toolCalls = 0;
  let failures = 0;

  while (rounds < maxRounds) {
    if (Date.now() > deadlineAt) return { json: null, rounds, toolCalls, aborted: "deadline" };
    rounds += 1;
    const remaining = Math.max(1, deadlineAt - Date.now());
    const response = await requestChat(messages, tools, {
      maxTokens: input.maxTokens ?? 2200,
      temperature: input.temperature ?? 0.2,
      timeoutMs: Math.min(remaining, 30000),
    });
    if (!response.ok) {
      return { json: null, rounds, toolCalls, aborted: `http_${response.status}` };
    }
    if (!response.toolCalls.length) {
      const json = extractJson(response.content);
      return { json, rounds, toolCalls, aborted: json ? null : "no_json" };
    }

    messages.push({ role: "assistant", content: response.content, tool_calls: response.toolCalls });
    for (const call of response.toolCalls as ChatToolCall[]) {
      if (toolCalls >= maxCalls) {
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: clipToolResult({ ok: false, error: { code: "BUDGET_EXCEEDED", message: "工具调用次数已用完，请直接基于已有结果输出最终 JSON。", retryable: false } }),
        });
        continue;
      }
      toolCalls += 1;
      const result = await executeSkill(call.function.name, call.function.arguments, input.context);
      failures = result.ok ? 0 : failures + 1;
      messages.push({ role: "tool", tool_call_id: call.id, content: clipToolResult(result) });
    }
    // 连续失败说明检索环境不可用，继续循环只会烧时间，交给上层兜底。
    if (failures >= 2) return { json: null, rounds, toolCalls, aborted: "tool_failures" };
  }

  messages.push({ role: "user", content: "检索时间已到，请不要再调用工具，直接基于以上结果输出最终 JSON。" });
  if (Date.now() >= deadlineAt) return { json: null, rounds, toolCalls, aborted: "deadline" };
  const final = await requestChat(messages, undefined, {
    maxTokens: input.maxTokens ?? 2200,
    temperature: input.temperature ?? 0.2,
    timeoutMs: Math.max(1, deadlineAt - Date.now()),
  });
  if (!final.ok) return { json: null, rounds, toolCalls, aborted: `http_${final.status}` };
  const json = extractJson(final.content);
  return { json, rounds, toolCalls, aborted: json ? null : "no_json" };
}
