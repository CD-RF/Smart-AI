import { NextResponse } from "next/server";
import { chatRequestSchema } from "@/lib/api/schemas";
import { requestSession } from "@/lib/security/session";
import { runChatFlow } from "@/lib/chat-flow";

export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  const parsed = chatRequestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "INVALID_CHAT_INPUT" }, { status: 400 });

  const result = await runChatFlow({ body: parsed.data, owner: requestSession(request) });
  if (!result.ok) return NextResponse.json({ error: result.error, message: result.message }, { status: result.status });
  return NextResponse.json({ task: result.task, reply: result.reply, message: result.message });
}
