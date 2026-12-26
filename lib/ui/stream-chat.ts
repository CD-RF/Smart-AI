import type { ChatFlowEvent } from "@/lib/chat-flow";
import { postJson } from "@/lib/http";

export type Progress = Extract<ChatFlowEvent, { type: "stage" | "sources" }>;

/** 收到 SSE 后不再重发有副作用的请求，避免网络中断造成重复追问和二次模型费用。 */
export async function streamChat<T>(body: Record<string, unknown>, progress: (event: Progress) => void, timeoutMs: number): Promise<T> {
  if (typeof ReadableStream === "undefined") return postJson<T>("/api/chat", body, timeoutMs);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch("/api/chat/stream", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: controller.signal,
    });
    if ([404, 405, 501].includes(response.status)) return postJson<T>("/api/chat", body, timeoutMs);
    if (!response.ok || !response.body) throw new Error("暂时无法处理，请检查输入或稍后重试。");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = done ? "" : frames.pop() ?? "";
        for (const frame of frames) {
          const line = frame.split(/\r?\n/).find(item => item.startsWith("data:"));
          if (!line) continue;
          const event: ChatFlowEvent = JSON.parse(line.slice(5).trim());
          if (event.type === "done") return event as T;
          if (event.type === "error") throw new Error(event.message);
          progress(event);
        }
        if (done) throw new Error("连接中断，请刷新查看任务是否已完成。");
      }
    } finally { await reader.cancel().catch(() => undefined); }
  } catch (error) {
    if (controller.signal.aborted) throw new Error("处理超时，请刷新查看任务状态。");
    if (error instanceof TypeError || error instanceof SyntaxError) throw new Error("连接中断，请检查网络后刷新。");
    throw error;
  } finally { clearTimeout(timeout); }
}
