import { confirmationItems } from "@/lib/ui/brief";
import { NextResponse } from "next/server";
import { confirmationSchema } from "@/lib/api/schemas";
import { ownedTask, updateDemoTask } from "@/lib/demo-data";
import { requestSession } from "@/lib/security/session";
import { recordAuditEvent } from "@/lib/security/audit";

export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  const parsed = confirmationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_CONFIRMATION", message: "请先逐条确认上方提示。" }, { status: 400 });
  }
  const task = ownedTask(parsed.data.taskId, requestSession(request));
  if (!task) {
    return NextResponse.json({ error: "TASK_NOT_FOUND", message: "这次咨询已失效，请重新开始。" }, { status: 404 });
  }
  if (task.status !== "WAITING_CONFIRMATION" || !task.guidance?.steps.length || !task.evidence.length || task.guidance.questions.length) {
    return NextResponse.json({ error: "TASK_NOT_WAITING_FOR_CONFIRMATION", message: "还没到生成告知书这一步，请先看完办理步骤。" }, { status: 409 });
  }

  // 用户勾选的提示会原样印在告知书上，便于到窗口逐条对照，因此按原文保存。
  const risks = confirmationItems(task.guidance);
  if (!risks.every(item => parsed.data.risks?.includes(item)) || parsed.data.risks?.length !== risks.length) {
    return NextResponse.json({ error: "CHECKLIST_CHANGED", message: "请核对当前方案的全部提醒后再生成告知书。" }, { status: 409 });
  }
  const confirmedAt = new Date().toISOString();
  const updated = updateDemoTask(task.id, { userConfirmed: true, acknowledgedRisks: risks, confirmedAt });
  recordAuditEvent({
    taskId: task.id,
    eventType: "USER_CONFIRMED",
    metadata: {
      riskLevel: task.riskLevel as "LOW" | "MEDIUM" | "HIGH",
      // 审计只记条数，不落用户原话，保持字段最小化。
      detail: `acknowledged=${risks.length}`,
    },
    createdAt: new Date(confirmedAt),
  });
  return NextResponse.json({
    taskId: task.id,
    acknowledged: true,
    confirmedAt,
    taskStatus: updated?.status,
    message: "已生成办理前自查告知书，可以打印或保存下来，办理时对照使用。",
  });
}
