import { describe, expect, it } from "vitest";
import { POST } from "../../app/api/confirmations/route";
import { createDemoTask, getDemoTask, updateDemoTask } from "../../lib/demo-data";
import { getAuditEvents } from "../../lib/security/audit";

describe("risk acknowledgement", () => {
  it("records acknowledgement without marking the application complete", async () => {
    const task = createDemoTask({ message: "医保咨询", region: "演示地区", year: "2026" }, "a".repeat(64));
    updateDemoTask(task.id, { status: "WAITING_CONFIRMATION" });
    const request = new Request("http://localhost/api/confirmations", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: `smart_ai_session=${"a".repeat(64)}` },
      body: JSON.stringify({ taskId: task.id, acknowledged: true }),
    });

    const response = await POST(request);
    const body = await response.json() as { acknowledged: boolean; taskStatus: string };

    expect(response.status).toBe(200);
    expect(body.acknowledged).toBe(true);
    expect(body.taskStatus).toBe("WAITING_CONFIRMATION");
    expect(getAuditEvents(task.id).at(-1)?.eventType).toBe("USER_CONFIRMED");
  });

  it("rejects confirmations that do not acknowledge the demo boundary", async () => {
    const response = await POST(new Request("http://localhost/api/confirmations", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: `smart_ai_session=${"a".repeat(64)}` },
      body: JSON.stringify({ taskId: "demo_invalid", acknowledged: false }),
    }));
    expect(response.status).toBe(400);
  });

  it("逐条确认后把提示写进告知书，并把确认时间记进审计", async () => {
    const owner = "b".repeat(64);
    const task = createDemoTask({ message: "医保咨询", region: "演示地区", year: "2026" }, owner);
    updateDemoTask(task.id, { status: "WAITING_CONFIRMATION" });
    const risks = ["这是办理指引，不是官方结论", "正式办理仍需本人或家人到官方渠道办理"];

    const response = await POST(new Request("http://localhost/api/confirmations", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: `smart_ai_session=${owner}` },
      body: JSON.stringify({ taskId: task.id, acknowledged: true, risks }),
    }));
    const body = await response.json() as { confirmedAt: string };

    expect(response.status).toBe(200);
    const saved = getDemoTask(task.id);
    expect(saved?.acknowledgedRisks).toEqual(risks);
    expect(saved?.confirmedAt).toBe(body.confirmedAt);
    // 审计只记条数，不落用户原话
    expect(getAuditEvents(task.id).at(-1)?.metadata.detail).toBe("acknowledged=2");
  });
});
