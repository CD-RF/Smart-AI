import { chatRequestSchema } from "@/lib/api/schemas";
import { requestSession } from "@/lib/security/session";
import { runChatFlow, type ChatFlowEvent } from "@/lib/chat-flow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 流式对话：把「理解 → 检索 → 核验 → 生成」四个阶段实时推给前端。
 *
 * 只推阶段与最终结果，不推模型的原始 token：
 * 我们的输出是结构化 JSON，逐字推送只会让用户看到一堆括号，
 * 真正需要“看见 AI 在做事”的是阶段与证据，而不是字符。
 */
export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  const parsed = chatRequestSchema.safeParse(body);
  if (!parsed.success) {
    return new Response(JSON.stringify({ error: "INVALID_CHAT_INPUT" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const owner = requestSession(request);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: ChatFlowEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true;
        }
      };
      try {
        const result = await runChatFlow({ body: parsed.data, owner, emit: send });
        if (!result.ok) send({ type: "error", message: result.message });
        else send({ type: "done", task: result.task, reply: result.reply, message: result.message });
      } catch {
        send({ type: "error", message: "生成失败，请重试。" });
      } finally {
        if (!closed) {
          try {
            controller.close();
          } catch {
            // 客户端已断开，忽略。
          }
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
