import { describe, expect, it } from "vitest";
import { POST } from "../../app/api/confirmations/route";
import { createDemoTask, getDemoTask } from "../../lib/demo-data";
import { confirmationItems } from "@/lib/ui/brief";
import { runChatFlow } from "@/lib/chat-flow";
import { getAuditEvents } from "../../lib/security/audit";

async function ready(owner: string) {
  const { id } = createDemoTask({ message: "居民医保缴费", region: "演示地区", year: "2026" }, owner);
  const result = await runChatFlow({ body: { taskId: id, answers: [] }, owner });
  if (!result.ok || !result.task.guidance) throw new Error("未能生成指引");
  return result.task;
}

describe("risk acknowledgement", () => {
  it("does not accept an empty or outdated checklist", async () => {
    const owner = "c".repeat(64);
    const task = await ready(owner);
    for (const risks of [[], ["过期方案的提醒"]]) {
      const response = await POST(new Request("http://localhost/api/confirmations", {
        method: "POST", headers: { "Content-Type": "application/json", cookie: `smart_ai_session=${owner}` },
        body: JSON.stringify({ taskId: task.id, acknowledged: true, risks }),
      }));
      expect(response.status).toBe(409);
      expect(getDemoTask(task.id)?.userConfirmed).toBe(false);
    }
  });
  it("records acknowledgement without marking the application complete", async () => {
    const task = await ready("a".repeat(64));
    const request = new Request("http://localhost/api/confirmations", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: `smart_ai_session=${"a".repeat(64)}` },
      body: JSON.stringify({ taskId: task.id, acknowledged: true, risks: confirmationItems(task.guidance) }),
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
    const task = await ready(owner);
    const risks = confirmationItems(task.guidance);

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
    expect(getAuditEvents(task.id).at(-1)?.metadata.detail).toBe(`acknowledged=${risks.length}`);
  });
});
