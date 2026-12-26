import { usableEvidence } from "@/lib/security/grounding";
import { resolveContext } from "@/lib/consultation";
import { ownedTask, inferServiceType, riskForServiceType, updateDemoTask, type DemoTask } from "@/lib/demo-data";
import { generateGuidance, prepareEvidence, answerFollowUp, type Guidance, type GuidanceAnswer, type GuidanceReply } from "@/lib/ai/guidance";
import { recordAuditEvent } from "@/lib/security/audit";
import { maskSensitiveText } from "@/lib/security/pii";
import type { PolicyEvidence, PolicyFilters } from "@/lib/rag/types";
import { findUniversity } from "@/lib/student-aid/universities";
import { inferAidContext, identifySchool, normalizeAcademicYear } from "@/lib/student-aid/lookup";
import { finishResearch, runResearchAgent, type AgentResearchResult } from "@/lib/ai/agent-orchestrator";
import { webVerifyEnabled } from "@/lib/skills/web-verify";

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
  aidScope?: { school: string; academicYear: string };
  clarification?: string;
  answers?: GuidanceAnswer[];
  followUp?: { kind: "question" | "other"; text: string };
  verify?: boolean;
};

export type ChatStage = "understand" | "retrieve" | "verify" | "generate";

export type ChatFlowEvent =
  | { type: "stage"; stage: ChatStage; label: string }
  | { type: "sources"; titles: string[] }
  | { type: "done"; task: DemoTask; reply?: GuidanceReply; message: string }
  | { type: "error"; message: string };

export type ChatFlowResult =
  | { ok: true; task: DemoTask; reply?: GuidanceReply; message: string }
  | { ok: false; status: number; error: string; message: string };

export type Emit = (event: ChatFlowEvent) => void;

const noop: Emit = () => undefined;

type ChatInput = {
  body: ChatFlowBody;
  owner: string | undefined;
  emit?: Emit;
  // 供离线评测复用同一批检索结果；HTTP 请求不能传入这些参数。
  evaluation?: { retrieve: (query: string, filters: PolicyFilters) => Promise<PolicyEvidence[]> };
};

// SSE 和普通接口可能同时命中同一任务。单实例内仅允许一次写入，防止慢回复覆盖新选择。
const runtime = globalThis as typeof globalThis & { activeConsultations?: Set<string> };
const active = runtime.activeConsultations ??= new Set<string>();

export async function runChatFlow(input: ChatInput): Promise<ChatFlowResult> {
  const id = input.body.taskId;
  if (!ownedTask(id, input.owner)) return { ok: false, status: 404, error: "TASK_NOT_FOUND", message: "这次咨询已经失效，请重新开始一次即可。" };
  if (active.has(id)) return { ok: false, status: 409, error: "TASK_BUSY", message: "该咨询正在处理中，请稍后刷新查看。" };
  active.add(id);
  try { return await processChat(input); }
  finally { active.delete(id); }
}

async function processChat(input: ChatInput): Promise<ChatFlowResult> {
  const started = Date.now();
  const emit = input.emit ?? noop;
  const { taskId, clarification, answers = [], followUp } = input.body;
  const task = ownedTask(taskId, input.owner);
  if (!task) return { ok: false, status: 404, error: "TASK_NOT_FOUND", message: "这次咨询已经失效，请重新开始一次即可。" };


  // 新增学校、身份或业务信息时重新判断缺项与检索范围；普通追问只追加回复。
  const refresh = followUp && (followUp.kind === "other" || identifySchool(followUp.text)
    || /我是|作为|已认定|认定过|户籍|参保地|20\d{2}|校奖学金|助学金|生源地|职工医保|居民医保|高龄津贴|护理补贴/.test(followUp.text));
  if (followUp && !refresh && !input.body.aidScope && task.guidance && task.evidence.length) {
    emit({ type: "stage", stage: "generate", label: "正在回答您的追问" });
    const { region, year } = task;
    const reply = await answerFollowUp({
      question: maskSensitiveText(followUp.text),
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
    const updated = updateDemoTask(task.id, { guidance: nextGuidance });
    recordAuditEvent({
      taskId: task.id,
      eventType: "FOLLOW_UP",
      metadata: { riskLevel: task.riskLevel, kind: followUp.kind },
      createdAt: new Date(),
    });
    return { ok: true, task: updated ?? task, reply, message: "已回复您的追问，可在下方继续追问。" };
  }

  const submitted = input.body.answers !== undefined;
  const saved = task.guidance?.consultation;
  const original = submitted && saved ? saved.original : task.message;
  const answered: GuidanceAnswer[] = answers.filter(item => item.answer.trim()).map(item => ({
    question: maskSensitiveText(item.question), answer: maskSensitiveText(item.answer),
  }));
  const answerText = answered.map((item) => item.answer).join("；");
  const extra = [clarification, followUp?.text, answerText].filter(Boolean).join("；");
  const safeClarification = extra ? maskSensitiveText(extra) : "";
  let message = safeClarification ? `${original} ${safeClarification}` : original;
  const scope = input.body.aidScope;
  if (scope) {
    const school = findUniversity(scope.school);
    if (!school || !normalizeAcademicYear(scope.academicYear) || task.serviceType !== "student_aid") {
      return { ok: false, status: 400, error: "INVALID_SCOPE", message: "请核对学校和学年。" };
    }
    const old = identifySchool(message);
    if (old) {
      const name = old.name.normalize("NFKC");
      message = message.normalize("NFKC").replaceAll(name, "").replaceAll(name.replace(/[()]/g, ""), "");
    }
    message = message.replace(/20\d{2}\s*[-－—–至/]\s*20\d{2}\s*(?:学年)?/g, "").trim();
    message = `${school.name} ${scope.academicYear} 学年 ${message}`;
  }
  if (message.length > 6000) {
    return { ok: false, status: 400, error: "MESSAGE_TOO_LONG", message: "补充内容过长，请重新创建任务。" };
  }

  emit({ type: "stage", stage: "understand", label: "正在理解您的情况" });
  const serviceType = task.serviceType === "unknown" ? inferServiceType(message) : task.serviceType;
  // 进入生源地等新分支时，原先按学校推断的城市不能当作用户填写的户籍地。
  const previous = resolveContext(task.serviceType, task.message);
  const added = safeClarification ? resolveContext(serviceType, safeClarification) : undefined;
  const { missingFields, region, year } = resolveContext(serviceType, message,
    (input.body.region ? maskSensitiveText(input.body.region) : undefined) ?? (submitted && saved ? saved.region : previous.region === task.region ? undefined : task.region),
    scope?.academicYear.slice(0, 4) ?? input.body.year ?? added?.year ?? (submitted && saved ? saved.year : task.year));

  emit({ type: "stage", stage: "retrieve", label: missingFields.length ? "正在确认还需要哪些信息" : "正在检索政策库" });
  let evidence: PolicyEvidence[] = [];
  let research: AgentResearchResult | null = null;
  if (!missingFields.length) {
    if (input.evaluation?.retrieve) {
      evidence = await input.evaluation.retrieve(message, {
        region,
        serviceType,
        asOf: year ? new Date(`${year}-12-31`) : new Date(),
      });
    } else {
      research = await runResearchAgent({
        message,
        serviceType,
        region,
        year,
        taskId: task.id,
        webAllowed: webVerifyEnabled(),
        onProgress: label => emit({ type: "stage", stage: "retrieve", label }),
      });
      evidence = research.evidence;
    }
  }

  if (evidence.length) emit({ type: "sources", titles: evidence.slice(0, 3).map(item => item.title) });
  const confirmedAnswers = submitted ? answered : !scope && !safeClarification ? saved?.answers : undefined;
  // 学生资助：把原话里识别到的学校（全国高校名单 + 已核验校方通知）带进解答，不限于已收录通知的几所学校。
  const aid = serviceType === "student_aid" ? inferAidContext(message) : null;

  // 右侧“依据与材料”命中的条目就是本地知识库；有证据才生成解答，没有证据继续拒答。
  let guidance: Guidance | null = null;
  let verifiedEvidence = evidence;
  if (!missingFields.length && (evidence.length || (!input.evaluation && identifySchool(message)))) {
    try {
      emit({ type: "stage", stage: "verify", label: "正在检查来源与适用条件" });
      const prepared = await prepareEvidence({
        coverage: research?.coverage,
        message,
        serviceType,
        region,
        year,
        evidence,
        aid,
        aiSummary: scope ? undefined : task.aiSummary,
        answered: confirmedAnswers,
        taskId: task.id,
        retrieval: research?.retrieval,
        // 用户勾选“核验官网原文”时强制核验；否则本地库未覆盖该地区才触发。
        verify: input.evaluation ? "off" : input.body.verify ? "always" : "auto",
      });
      verifiedEvidence = prepared.evidence;
      const verifying = prepared.web.verification;
      emit({
        type: "stage",
        stage: "verify",
        label: verifying
          ? `原文一致 ${verifying.consistent} 条，存在差异 ${verifying.conflicting} 条，未核实 ${verifying.unverified} 条`
          : prepared.coverage.covered
            ? "该地区已有专门条目"
            : "该地区暂无专门条目，按全国口径整理",
      });
      emit({ type: "stage", stage: "generate", label: confirmedAnswers ? "正在按您的回答整理步骤" : "正在判断是否需要补充信息" });
      guidance = await generateGuidance({
        message,
        serviceType,
        region,
        year,
        evidence: prepared.evidence,
        aid,
        aiSummary: scope ? undefined : task.aiSummary,
        answered: confirmedAnswers,
        taskId: task.id,
        verify: input.evaluation ? "off" : input.body.verify ? "always" : "auto",
        prepared,
        fixedEvidence: Boolean(input.evaluation),
        onProgress: label => emit({ type: "stage", stage: "generate", label }),
      });
      if (!usableEvidence(verifiedEvidence).length) {
        guidance.understanding = `${identifySchool(message)?.name ?? "本次咨询"}暂无可直接引用的适用条目，请核实官方原文。`;
        guidance.questions = [];
        guidance.steps = [];
        guidance.materials = [];
        guidance.riskNotes = ["未找到适用条目，不能据此判断资格、时间或金额。"];
      }
      if (research) finishResearch(research, prepared, guidance, started);
      if (submitted) {
        guidance.consultation = {
          original, questions: saved?.questions ?? task.guidance?.questions ?? [], answers: answered,
          region: saved ? saved.region : previous.region === task.region ? undefined : task.region,
          year: saved ? saved.year : task.year,
        };
        guidance.answered = true;
        guidance.questions = [];
      } else if (saved && !scope && !safeClarification) {
        guidance.consultation = saved;
        guidance.answered = true;
        guidance.questions = [];
      }
      guidance.replies = scope || submitted ? [] : task.guidance?.replies ?? [];
      if (followUp) {
        const reply = await answerFollowUp({ question: maskSensitiveText(followUp.text), kind: followUp.kind,
          message, serviceType, region, year, evidence: verifiedEvidence, guidance });
        guidance.replies = [...guidance.replies, reply];
      }
    } catch {
      if (!guidance) return { ok: false, status: 503, error: "GUIDANCE_UNAVAILABLE", message: "这次未能整理出方案，已保留原任务，请重试。" };
    }
  }

  const asking = Boolean(guidance?.questions.length);
  const ready = Boolean(guidance?.steps.length && !asking && usableEvidence(verifiedEvidence).length);
  if (asking && guidance) {
    guidance.steps = [];
    guidance.materials = [];
    guidance.claims = [];
  }
  const updated = updateDemoTask(task.id, {
    message,
    serviceType,
    riskLevel: riskForServiceType(serviceType),
    title: serviceType === "medical_insurance" ? "居民医保办理咨询" : serviceType === "student_aid" ? "高校学生资助咨询" : serviceType === "elderly_disability_service" ? "老年与残障服务咨询" : "请补充办理事项",
    knownFacts: [message],
    aiSummary: scope ? undefined : task.aiSummary,
    missingFields,
    evidence: verifiedEvidence,
    guidance,
    agentTrace: guidance?.agentTrace ?? research?.trace ?? null,
    region,
    year,
    userConfirmed: false,
    acknowledgedRisks: [],
    confirmedAt: undefined,
    status: ready ? "WAITING_CONFIRMATION" : "CLARIFYING",
    plan: ready && guidance ? guidance.steps.map(step => step.title) : [],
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
      : usableEvidence(verifiedEvidence).length
        ? guidance
          ? asking ? "请先确认下方与您咨询有关的信息，选好后再生成方案。" : submitted
            ? "已根据补充内容更新办理步骤。"
            : "已按现有信息整理办理步骤，可直接查看或继续补充。"
          : "已完成政策检索。以下依据公开政策摘要整理，请以官方原文为准。"
        : "暂未找到可直接引用的政策条目，因此不给出确定结论。",
  };
}
