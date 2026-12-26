import { listAuditRows, recordAuditRow } from "@/lib/store";

export type AuditEvent = {
  taskId: string;
  eventType: "POLICY_USED" | "NO_EVIDENCE" | "TOOL_CALLED" | "USER_CONFIRMED" | "RISK_TRIGGERED" | "MODEL_RETRY" | "FOLLOW_UP";
  /** detail 只放提示条目的序号与摘要，不落用户原话，保持审计字段最小化。 */
  metadata: { riskLevel?: "LOW" | "MEDIUM" | "HIGH"; kind?: "question" | "other"; detail?: string };
  createdAt: Date;
};

export function recordAuditEvent(event: AuditEvent) {
  recordAuditRow(
    event.taskId,
    event.eventType,
    event.metadata.riskLevel ?? null,
    event.createdAt.toISOString(),
    event.metadata.detail ?? null,
  );
}

export function getAuditEvents(taskId: string): AuditEvent[] {
  return listAuditRows(taskId).map((row) => ({
    taskId: row.task_id,
    eventType: row.event_type as AuditEvent["eventType"],
    metadata: {
      riskLevel: (row.risk_level as AuditEvent["metadata"]["riskLevel"]) ?? undefined,
      detail: row.detail ?? undefined,
    },
    createdAt: new Date(row.created_at),
  }));
}
