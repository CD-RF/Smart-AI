import { ownedTask, inferServiceType, riskForServiceType, updateDemoTask, type DemoTask } from "@/lib/demo-data";
import { searchPolicies } from "@/lib/rag/retriever";
import { generateGuidance, prepareEvidence, answerFollowUp, type Guidance, type GuidanceAnswer, type GuidanceReply } from "@/lib/ai/guidance";
import { recordAuditEvent } from "@/lib/security/audit";
import { maskSensitiveText } from "@/lib/security/pii";

/**
 * 一次对话请求的完整流程，供 JSON 接口与 SSE 接口共用。
 *
 * 抽出这一层的原因：流式与普通返回只差「怎么把进度送出去」，
 * 业务逻辑必须只有一份，否则两条路径迟早跑偏。
 */

export type ChatFlowBody = {
  taskId: string;
  region?: string;
  year?: string;
  clarification?: string;
  answers?: GuidanceAnswer[];
  followUp?: { kind: "question" | "other"; text: string };
  verify?: boolean;
};

export type ChatStage = "understand" | "retrieve" | "verify" | "generate";

export type ChatFlowEvent =
  | { type: "stage"; stage: ChatStage; label: string }
  | { type: "done"; task: DemoTask; reply?: GuidanceReply; message: string }
  | { type: "error"; message: string };

export type ChatFlowResult =
  | { ok: true; task: DemoTask; reply?: GuidanceReply; message: string }
  | { ok: false; status: number; error: string; message: string };

export type Emit = (event: ChatFlowEvent) => void;

const noop: Emit = () => undefined;

export async function runChatFlow(input: {
  body: ChatFlowBody;
  owner: string | undefined;
  emit?: Emit;
}): Promise<ChatFlowResult> {
  const emit = input.emit ?? noop;
  const { taskId, clarification, answers = [], followUp } = input.body;
  const task = ownedTask(taskId, input.owner);
  if (!task) return { ok: false, status: 404, error: "TASK_NOT_FOUND", message: "这次咨询已经失效，请重新开始一次即可。" };
  const region = input.body.region ?? task.region;
  const year = input.body.year ?? task.year;

  // 结论之后的“继续追问 / 其他情况”：不重跑整份指引，只追加一条针对性回答。
  if (followUp && task.guidance && task.evidence.length) {
    emit({ type: "stage", stage: "generate", label: "正在回答您的追问" });
    const reply = await answerFollowUp({
      question: followUp.text,
      kind: followUp.kind,
      message: task.message,
      serviceType: task.serviceType,
      region,
      year,
      evidence: task.evidence,
      guidance: task.guidance,
    });
    const nextGuidance: Guidance = {
      ...task.guidance,
      replies: [...(task.guidance.replies ?? []), reply],
    };
    const updated = updateDemoTask(task.id, { guidance: nextGuidance, region: region ?? task.region, year: year ?? task.year });
    recordAuditEvent({
      taskId: task.id,
      eventType: "FOLLOW_UP",
      metadata: { riskLevel: task.riskLevel, kind: followUp.kind },
      createdAt: new Date(),
    });
    return { ok: true, task: updated ?? task, reply, message: "已回复您的追问，可在下方继续追问。" };
  }

  const answered: GuidanceAnswer[] = answers.filter((item) => item.answer.trim().length > 0);
  const answerText = answered.map((item) => `${item.question}：${item.answer}`).join("；");
  const followUpAsText = followUp && !(task.guidance && task.evidence.length) ? followUp.text : undefined;
  const extra = [clarification, followUpAsText, answerText].filter(Boolean).join("；");
  const safeClarification = extra ? maskSensitiveText(extra) : "";
  const message = safeClarification ? `${task.message} ${safeClarification}` : task.message;
  if (message.length > 6000) {
    return { ok: false, status: 400, error: "MESSAGE_TOO_LONG", message: "补充内容过长，请重新创建任务。" };
  }

  emit({ type: "stage", stage: "understand", label: "正在理解您的情况" });
  const serviceType = task.serviceType === "unknown" ? inferServiceType(message) : task.serviceType;
  const missingFields = serviceType === "unknown"
    ? ["具体想办理的事项"]
    : [
        !region ? "所在省、市、区" : "",
        serviceType === "medical_insurance" && !year ? "办理年份" : "",
      ].filter(Boolean);

  emit({ type: "stage", stage: "retrieve", label: missingFields.length ? "正在确认还需要哪些信息" : "正在检索政策库" });
  const evidence = missingFields.length
    ? []
    : await searchPolicies(message, {
        region,
        serviceType,
        asOf: year ? new Date(`${year}-12-31`) : new Date(),
      });

  // 右侧“依据与材料”命中的条目就是本地知识库；有证据才生成解答，没有证据继续拒答。
  let guidance: Guidance | null = null;
  let verifiedEvidence = evidence;
  if (!missingFields.length && evidence.length) {
    try {
      const prepared = await prepareEvidence({
        message,
        serviceType,
        region,
        year,
        evidence,
        aiSummary: task.aiSummary,
        answered: answered.length ? answered : undefined,
        taskId: task.id,
        // 用户勾选“核验官网原文”时强制核验；否则本地库未覆盖该地区才触发。
        verify: input.body.verify ? "always" : "auto",
      });
      verifiedEvidence = prepared.evidence;
      const verifying = prepared.web.verification;
      emit({
        type: "stage",
        stage: "verify",
        label: verifying
          ? `已核验 ${verifying.checked} 条官网原文`
          : prepared.coverage.covered
            ? "该地区已有专门条目"
            : "该地区暂无专门条目，按全国口径整理",
      });
      emit({ type: "stage", stage: "generate", label: answered.length ? "正在按您的回答重排步骤" : "正在生成办理步骤" });
      guidance = await generateGuidance({
        message,
        serviceType,
        region,
        year,
        evidence: prepared.evidence,
        aiSummary: task.aiSummary,
        answered: answered.length ? answered : undefined,
        taskId: task.id,
        verify: input.body.verify ? "always" : "auto",
        prepared,
      });
    } catch {
      guidance = null;
    }
  }

  const updated = updateDemoTask(task.id, {
    message,
    serviceType,
    riskLevel: riskForServiceType(serviceType),
    title: serviceType === "medical_insurance" ? "居民医保办理咨询" : serviceType === "student_aid" ? "高校学生资助咨询" : serviceType === "elderly_disability_service" ? "老年与残障服务咨询" : "请补充办理事项",
    knownFacts: [message],
    missingFields,
    evidence: verifiedEvidence,
    guidance,
    agentTrace: guidance?.agentTrace ?? null,
    region: region ?? task.region,
    year: year ?? task.year,
    userConfirmed: false,
    acknowledgedRisks: [],
    confirmedAt: undefined,
    status: missingFields.length ? "CLARIFYING" : "WAITING_CONFIRMATION",
    plan: missingFields.length ? [] : ["确认当地官方办理渠道", "核对材料是否齐全", "带着自查告知书到窗口核实后再正式办理"],
  });
  if (!missingFields.length) {
    recordAuditEvent({
      taskId: task.id,
      eventType: evidence.length ? "POLICY_USED" : "NO_EVIDENCE",
      metadata: { riskLevel: riskForServiceType(serviceType) },
      createdAt: new Date(),
    });
  }

  return {
    ok: true,
    task: updated ?? task,
    message: missingFields.length
      ? `还需要确认：${missingFields.join("、")}`
      : evidence.length
        ? guidance
          ? answered.length
            ? "已按您的回答更新结论与办理步骤，可继续点选剩余问题或直接看流程。"
            : "已按右侧列出的政策条目整理办理全流程，请先确认下方问题，再对照步骤办理。"
          : "已完成政策检索。以下依据公开政策摘要整理，请以官方原文为准。"
        : "暂未找到可直接引用的政策条目，因此不给出确定结论。",
  };
}
