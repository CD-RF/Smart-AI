"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, ExternalLink, MapPin, Mic, Paperclip, Send, ShieldCheck, Square, Volume2 } from "lucide-react";
import { useAccessibilityPreferences } from "@/components/accessibility-provider";
import { MaterialReportView } from "@/components/material-report";
import { confirmationItems } from "@/lib/ui/brief";
import { ActionBrief } from "./action-brief";
import type { ParsedMaterial } from "@/components/upload-dialog";
import { detectRegion, detectServiceType, detectYear } from "@/lib/documents/extract";
import { amapSearchUrl, mapKeyword } from "@/lib/geo/map";
import { postJson } from "@/lib/http";
import { cleanPolicyTitle } from "@/lib/policies/display";
import { officialSources } from "@/lib/policies/official-sources";


import { AiWorkflowCard } from "./ai-workflow-card";
import type { GuidanceAnswer } from "@/lib/ai/guidance";
import { guidanceExample } from "@/lib/ui/examples";

import type { DemoTask as Task } from "@/lib/demo-data";
import { EvidenceList, ClaimSources } from "./evidence-list";
import { streamChat } from "@/lib/ui/stream-chat";

const UploadDialog = dynamic(() => import("./upload-dialog").then(m => m.UploadDialog));
const ConsultationWizard = dynamic(() => import("./consultation-wizard").then(m => m.ConsultationWizard));

type Props = {
  initialTask?: Task;
  initialMessage?: string;
  placeholder?: string;
  scenario?: "medical_insurance" | "student_aid" | "elderly_disability_service";
};

export function TaskWorkspace({ initialTask, initialMessage = "", placeholder, scenario }: Props) {
  const router = useRouter();
  const { preferences } = useAccessibilityPreferences();
  const [task, setTask] = useState<Task | undefined>(initialTask);
  const [message, setMessage] = useState(initialMessage);
  const [region, setRegion] = useState("");
  const [year, setYear] = useState("");
  const [clarification, setClarification] = useState("");
  const [notice, setNotice] = useState("");
  const [isListening, setIsListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [materials, setMaterials] = useState<ParsedMaterial[]>([]);
  const [serviceHint, setServiceHint] = useState<typeof scenario>(scenario);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [sourceTitles, setSourceTitles] = useState<string[]>([]);
  const [stage, setStage] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [freeFor, setFreeFor] = useState<"none" | "followup">("none");
  const [followUpDraft, setFollowUpDraft] = useState("");
  const guidanceRef = useRef<HTMLElement | null>(null);
  const messageRef = useRef<HTMLTextAreaElement | null>(null);
  const lastGuidanceAt = useRef<string | undefined>(initialTask?.guidance?.updatedAt);
  const recognitionRef = useRef<{ lang: string; onerror: (() => void) | null; start: () => void; stop: () => void; onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null } | null>(null);

  useEffect(() => {
    if (!initialTask) {
      try {
        const saved = sessionStorage.getItem("smart-ai:initial-message");
        if (saved) {
          setMessage(saved);
          sessionStorage.removeItem("smart-ai:initial-message");
        }
      } catch { /* Text entry is still available when storage is blocked. */ }
    }
    return () => {
      recognitionRef.current?.stop();
      window.speechSynthesis?.cancel();
    };
  }, [initialTask]);

  useEffect(() => {
    const stamp = task?.guidance?.updatedAt;
    if (!stamp || stamp === lastGuidanceAt.current) return;
    lastGuidanceAt.current = stamp;
    guidanceRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" });
  }, [task?.guidance?.updatedAt]);

  useEffect(() => {
    try {
      const storageKey = initialTask ? `smart-ai:material:${initialTask.id}` : "smart-ai:material";
      const raw = sessionStorage.getItem(storageKey);
      if (!raw) return;
      sessionStorage.removeItem(storageKey);
      const payload = JSON.parse(raw) as { at?: number; files?: ParsedMaterial[]; region?: string; year?: string };
      // 超时（10 分钟）就丢弃，避免回到新建页时出现上次的材料
      if (!payload.at || Date.now() - payload.at > 10 * 60 * 1000) return;
      if (Array.isArray(payload.files) && payload.files.length) setMaterials(payload.files);
      if (!initialTask) {
        if (payload.region) setRegion(payload.region);
        if (payload.year) setYear(payload.year);

        return;
      }

    } catch { /* 浏览器禁用存储时忽略 */ }
  }, [initialTask]);

  const saved = task?.guidance?.consultation;
  const asking = Boolean(task?.guidance?.questions.length || (editing && saved?.questions.length));
  const schoolLinks = task?.guidance?.web.school;

  function submitAnswers(answers: GuidanceAnswer[]) {
    if (!task || pending) return;
    void run(async () => {
      const data = await chatWithProgress<{ task?: Task; message?: string }>({ taskId: task.id, answers }, 90000);
      if (data.task) { setTask(data.task); setRegion(""); setYear(""); }
      setAcknowledged([]);
      setEditing(false);
      setFreeFor("none");
      setNotice(data.message ?? "已更新解答。");
    });
  }

  function submitFollowUp(text: string) {
    const active = task;
    if (!active?.guidance || !text.trim()) return;
    void run(async () => {
      const data = await chatWithProgress<{ task?: Task; message?: string }>({
        taskId: active.id,
        followUp: { kind: "question", text: text.trim() },
      }, 60000);
      if (data.task) setTask(data.task);
      if (data.task && !data.task.userConfirmed) setAcknowledged([]);
      setFollowUpDraft("");
      setFreeFor("none");
      setNotice(data.message ?? "已回复。");
    });
  }

  async function chatWithProgress<T>(body: Record<string, unknown>, timeoutMs: number): Promise<T> {
    try {
      return await streamChat<T>(body, event => {
        if (event.type === "stage") setStage(event.label);
        if (event.type === "sources") setSourceTitles(event.titles);
      }, timeoutMs);
    } finally {
      setStage(null);
      setSourceTitles([]);
    }
  }

  async function run(action: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setNotice("");
    try { await action(); }
    catch (error) { setNotice(error instanceof Error ? error.message : "处理失败，请重试。"); }
    finally { busy.current = false; setPending(false); }
  }

  const stages = useMemo(() => [
    ["UNDERSTAND", "理解需求"],
    ["CLARIFY", "补充信息"],
    ["RETRIEVE", "检索政策"],
    ["CHECK_DOCUMENTS", "检查材料"],
    ["CONFIRM", "办理前确认"],
  ], []);

  async function createTask(overrides?: { materials?: ParsedMaterial[]; message?: string; region?: string; year?: string; serviceType?: typeof scenario }) {
    const text = (overrides?.message ?? message).trim();
    if (!text) {
      setNotice("请先描述您想办理的事情。");
      return;
    }
    // 校方通知不再切到独立查询页：和其他事项一样建立任务，在原工作台继续，结果直接列在当前页面。
    const data = await postJson<Task>("/api/tasks", {
      message: text, serviceType: overrides?.serviceType ?? serviceHint,
      region: (overrides?.region ?? region).trim() || undefined,
      year: overrides?.year || year || undefined,
    }, 25000);
    setTask(data);
    const transfer = overrides?.materials ?? materials;
    if (transfer.length) {
      try { sessionStorage.setItem(`smart-ai:material:${data.id}`, JSON.stringify({ at: Date.now(), files: transfer.map((file, i) => ({ ...file, name: `材料 ${i + 1}`, report: { ...file.report, file: { ...file.report.file, name: `材料 ${i + 1}` } }, text: "" })) })); } catch { /* 手动核对仍可用 */ }
    }
    if (!data.missingFields.length) {
      setNotice("");
      let result: { task?: Task; message?: string };
      try {
        result = await chatWithProgress({ taskId: data.id }, 90000);
      } catch (error) {
        // 初次处理时页面还在新建路由；保留任务地址，网络恢复后可以重试同一任务。
        window.history.replaceState(null, "", `/task/${data.id}`);
        throw error;
      }
      if (result.task) setTask(result.task);
      setNotice(result.message ?? "处理完成。");
      // 生成完再切路由，避免服务端渲染用旧数据把刚生成的解答覆盖掉
      router.replace(`/task/${data.id}`);
      return;
    }
    router.replace(`/task/${data.id}`);
    setNotice(`还需要确认：${data.missingFields.join("、")}`);
  }

  async function continueTask() {
    if (!task) return;
    const supplied = clarification.trim();
    if (task.serviceType === "unknown" && !supplied) {
      setNotice("请先说明您想办理的具体事项。");
      return;
    }
    if (task.missingFields.includes("所在省、市、区") && !region.trim()) {
      setNotice("请填写办理地区，提供所在城市即可，无需详细地址。");
      return;
    }
    if (task.missingFields.includes("办理年份") && !/^\d{4}$/.test(year)) {
      setNotice("请填写四位数办理年份。");
      return;
    }
    const data = await chatWithProgress<{ task?: Task; message?: string }>({
      taskId: task.id,
      region: task.missingFields.includes("所在省、市、区") ? region.trim() : undefined,
      year: task.missingFields.includes("办理年份") ? year : undefined,
      clarification: supplied || undefined,
    }, 90000);
    if (data.task) setTask(data.task);
    setClarification("");
    setRegion("");
    setYear("");
    setAcknowledged([]);
    setNotice(data.message ?? "处理完成。");
  }

  function startVoice() {
    if (isListening) { recognitionRef.current?.stop(); return; }
    const voiceWindow = window as typeof window & {
      SpeechRecognition?: new () => NonNullable<typeof recognitionRef.current>;
      webkitSpeechRecognition?: new () => NonNullable<typeof recognitionRef.current>;
    };
    const SpeechRecognition = voiceWindow.SpeechRecognition ?? voiceWindow.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setNotice("请使用 Edge 或 Chrome 的语音识别，或直接输入文字。");
      return;
    }
    const recognition = new SpeechRecognition();
    recognitionRef.current = recognition;
    recognition.lang = "zh-CN";
    recognition.onerror = () => { setIsListening(false); setNotice("未能识别语音，您可以改用文字。"); };
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results).map((result) => result[0].transcript).join("");
      setMessage((current) => `${current}${transcript}`.slice(0, 2000));
    };
    recognition.onend = () => setIsListening(false);
    setIsListening(true);
    try { recognition.start(); } catch { recognition.onerror(); }
  }

  function speak(text: string) {
    if (speaking) {
      window.speechSynthesis?.cancel();
      setSpeaking(false);
      return;
    }

    if (!("speechSynthesis" in window)) {
      setNotice("请使用 Edge 或 Chrome 的语音播报，或阅读文字版。");
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "zh-CN";
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => { setSpeaking(false); setNotice("朗读已中止，可以继续阅读文字版。"); };
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  }

  async function handleUploaded(files: ParsedMaterial[], failures: string[]) {
    setMaterials(files);
    const combined = files.map((item) => item.text).join("\n").slice(0, 6000);
    const detectedRegion = detectRegion(combined);
    const detectedYear = detectYear(combined);
    const detectedService = detectServiceType(combined);
    if (!task && detectedService && !scenario) setServiceHint(detectedService);
    if (!task && detectedRegion) setRegion(detectedRegion);
    if (!task && detectedYear) setYear(detectedYear);
    const summary = failures.length
      ? `已解析 ${files.length} 份，另有 ${failures.length} 份失败。`
      : `已解析 ${files.length} 份材料。`;

    if (task) {
      setNotice(`${summary}报告见下方。`);
      return;
    }

    const text = message.trim();
    if (!text) {
      // 没有文字时，先按材料替用户起一句话，让用户确认或改写后再开始
      setMessage(buildMaterialPrompt(files));
      setNotice(`${summary}下面这句是按材料起的头，请确认或改成您想问的，再点“识别事项”。`);
      window.setTimeout(() => messageRef.current?.focus(), 60);
      return;
    }

    setNotice(`${summary}正在按材料开始识别…`);
    await run(async () => {
      await createTask({
        materials: files,
        message: text,
        region: detectedRegion || region,
        year: detectedYear || year,
        serviceType: serviceHint || detectedService || undefined,
      });
    });
  }

  function buildMaterialPrompt(files: ParsedMaterial[]): string {
    const label = `${files.length} 份材料`;
    return `我上传了${label}，想确认这件事现在该怎么办理、需要带哪些材料、我准备的是否齐全。`;
  }
  /** 生成《办理前自查告知书》：记录用户勾选过的提示，并留审计痕迹。 */
  async function confirmBeforeApplying() {
    if (!task) return;
    const data = await postJson<{ message?: string; acknowledged?: boolean; confirmedAt?: string }>(
      "/api/confirmations",
      { taskId: task.id, acknowledged: true, risks: acknowledged },
    );
    setTask({ ...task, userConfirmed: data.acknowledged, acknowledgedRisks: acknowledged, confirmedAt: data.confirmedAt });
    setNotice(data.message ?? "已生成告知书。");
  }

  const currentStatus = asking ? "CLARIFYING" : task?.status ?? "UNDERSTAND";
  const statusIndex = currentStatus === "CLARIFYING" ? 1 : currentStatus === "RETRIEVING" ? 2 : currentStatus === "CHECKING_DOCUMENTS" ? 3 : currentStatus === "WAITING_CONFIRMATION" ? 4 : 0;
  const verification = task?.guidance?.web.verification ?? null;
  const officialLinks = officialSources(task?.serviceType);

  // 逐条确认清单：先用解答里针对本事项的提醒，再补三条通用提醒，最多 4 条，避免让人一屏读不完。
  const confirmItems = confirmationItems(task?.guidance);
  const acknowledgedList = task?.userConfirmed ? (task.acknowledgedRisks ?? []) : acknowledged;
  const allAcknowledged = confirmItems.every((item) => acknowledgedList.includes(item));
  const example = guidanceExample(task?.serviceType);

  return (
    <div className="task-layout" aria-busy={pending}>
      <aside className="task-sidebar">
        <span className="eyebrow">办理任务</span>
        <h1 className="task-title">{task?.title ?? "开始梳理一件事"}</h1>
        <div className="task-timeline" aria-label="任务进度">
          {stages.map(([key, label], index) => (
            <div className={`timeline-item ${index <= statusIndex ? "active" : ""}`} key={key} aria-current={index === statusIndex ? "step" : undefined}>
              <span className="timeline-dot">{index < statusIndex ? <CheckCircle2 size={15} /> : index + 1}</span>
              <span>{label}</span>
            </div>
          ))}
        </div>
        <div className="risk-card">
          <ShieldCheck size={18} aria-hidden="true" />
          <span>涉及资格、缴费或权益时，以当地窗口答复为准。</span>
        </div>
      </aside>

      <section className="task-center">
        {/* 进度已经由左侧时间线表达，这里不再重复状态标签（未开始 / 内部状态码对用户没有信息量）。 */}
        <div className="panel-heading"><div><span className="eyebrow">AI 办理引导</span><h2>先把情况说明白</h2></div></div>
        <div className="message-card assistant">
          <strong>Smart AI</strong>
          {task?.analysisSource && task.analysisSource !== "rules" && (
            <span className="ai-badge">{task.analysisSource === "dashscope" ? "百炼辅助理解" : "DeepSeek 辅助理解"}</span>
          )}
          <p>{task?.missingFields.length ? `还需要您补充：${task.missingFields.join("、")}。` : asking ? "请先确认与这次咨询有关的信息，再生成办理方案。" : task && !task.guidance ? pending ? "正在查找适用的政策。" : "暂时没有足够依据生成方案。可调整描述后重新咨询。" : task ? "已根据您的描述整理。涉及具体资格和时间，请核对相应的官方通知。" : "可以用文字或语音描述要办理的事情。系统会先识别事项，再追问必要信息。"}</p>
          {task?.aiSummary && <p className="ai-summary">{task.aiSummary}</p>}
        </div>
        {task && <div className="message-card user"><strong>您描述的情况</strong><p>{task.message}</p></div>}
        {!task && <div className="task-input-area"><textarea ref={messageRef} maxLength={2000} value={message} onChange={(event) => setMessage(event.target.value)} placeholder={placeholder ?? "例如：帮家人咨询医保缴费、学生资助或老年服务的办理。"} aria-label="描述办理需求" /><div className="input-actions"><button className="small-action" type="button" onClick={() => setUploadOpen(true)}><Paperclip size={16} />上传材料或图片</button><button className="small-action" type="button" onClick={startVoice}><Mic size={16} />{isListening ? "停止听写" : "语音输入"}</button><button className="primary-button" type="button" disabled={pending} onClick={() => void run(createTask)}><Send size={16} />识别事项</button></div></div>}
        {task?.missingFields.length ? (
          <div className="clarify-form">
            {task.serviceType === "unknown" && (
              <label className="clarify-wide">请描述具体办理事项
                <input value={clarification} onChange={event => setClarification(event.target.value)} placeholder="例如：居民医保缴费、学生资助申请或护理补贴申领" />
              </label>
            )}
            {task.missingFields.includes("所在省、市、区") && (
              <label>所在省、市、区（{task.serviceType === "medical_insurance" ? "参保地" : /生源地/.test(task.message) ? "户籍地" : "办理地"}）
                <input value={region} onChange={event => setRegion(event.target.value)} placeholder="城市即可，无需街道门牌" />
              </label>
            )}
            {task.missingFields.includes("办理年份") && (
              <label>办理年份<input value={year} onChange={event => setYear(event.target.value)} inputMode="numeric" /></label>
            )}
            <button className="primary-button" type="button" disabled={pending} onClick={() => void run(continueTask)}><Send size={16} />继续梳理</button>
          </div>
        ) : task && (
          <div className="task-actions">
            <button className="primary-button" type="button" disabled={pending} onClick={() => void run(continueTask)}><Send size={16} />重新检查任务</button>
            <button className="small-action" type="button" disabled={pending} onClick={() => setUploadOpen(true)}><Paperclip size={16} />上传材料解析</button>
          </div>
        )}
        {pending && <p role="status" aria-live="polite" className="stage-status"><span className="stage-dots" aria-hidden="true"><i /><i /><i /></span>{stage ?? "正在处理，请稍候…"}</p>}
        {pending && sourceTitles.length > 0 && <ul className="live-sources" aria-label="正在核对的政策">{sourceTitles.map((title, i) => <li key={i}>{cleanPolicyTitle(title)}</li>)}</ul>}
        {notice && <p className="notice" role="status">{notice}</p>}

        {materials.length > 0 && (
          <details className="material-report-details">
            <summary>
              <span className="eyebrow">材料解析</span>
              已解析 {materials.length} 份材料，查看核对报告
            </summary>
            <div className="material-report-list">
              {materials.slice(0, 3).map((item) => (
                <MaterialReportView key={`${item.name}-${item.size}`} report={item.report} />
              ))}
              {materials.length > 3 && <p className="notice">另有 {materials.length - 3} 份材料已解析，报告只展示前 3 份。</p>}
            </div>
          </details>
        )}

        {task?.guidance && (
          <section className="guidance-panel" aria-labelledby="guidance-heading" ref={guidanceRef}>
            <div className="guidance-head">
              <div>
                <span className="eyebrow">公开政策 · 办理路径</span>
                <h3 id="guidance-heading">{asking ? "先确认几个关键信息" : task.guidance.steps.length ? "您这件事，可以这样办" : "还需要核实官方依据"}</h3>
              </div>
              <span className="status-pill">{task.guidance.generatedBy !== "rules" ? "AI 整理" : "政策库整理"}</span>
            </div>
            <AiWorkflowCard guidance={task.guidance} />

            {asking ? (
              <ConsultationWizard key={task.guidance.updatedAt} message={saved?.original ?? task.message}
                serviceType={task.serviceType} year={saved ? saved.year : task.year}
                questions={saved?.questions ?? task.guidance.questions} previous={saved?.answers}
                pending={pending} submit={submitAnswers} />
            ) : <>
            {saved && saved.questions.length > 0 && (
              <div className="wizard-collapsed">
                <div className="wizard-collapsed-text">
                  <h4>{saved.answers.length ? `已确认的 ${saved.answers.length} 项信息` : "已按现有信息整理"}</h4>
                  <p className="guidance-hint">{saved.answers.map(a => a.answer).join("；") || "已跳过的问题不作为判断依据。"}</p>
                </div>
                <button type="button" className="recheck-button" disabled={pending} onClick={() => { setEditing(true); setNotice(""); }}>重新确认</button>
              </div>
            )}
            {task.guidance.steps.length > 0 && task.guidance.scopeNotice && <p className="guidance-understanding"><strong>适用范围：</strong>{task.guidance.scopeNotice}</p>}
            {task.guidance.steps.length > 0 && !task.guidance.scopeNotice && task.guidance.generatedBy !== "rules" && <p className="guidance-understanding">{task.guidance.understanding}</p>}
            {task.guidance.steps.length > 0 && <ActionBrief key={task.guidance.updatedAt} task={task} files={materials} speak={speak} speaking={speaking} />}
            {schoolLinks && (
              <div className="guidance-block">
                <h4>{schoolLinks.school} · 官网检索</h4>
                <p>{schoolLinks.note}</p>
                {schoolLinks.results.map(item => <p key={item.url}><a href={item.url} target="_blank" rel="noreferrer">{item.title}</a>{item.snippet && <span className="campus-quote">原文摘录：{item.snippet}</span>}</p>)}
              </div>
            )}
            {task.guidance.steps.length > 0 && (
              <div className="guidance-block">
                <h4>从头到尾的办理顺序</h4>
                <ol className="guidance-steps">
                  {task.guidance.steps.map((step, index) => {
                    const where = step.where?.trim() || "就近的政务服务中心或社区服务站";
                    const keyword = mapKeyword(where);
                    return (
                      <li key={`${step.title}-${index}`}>
                        <span className="step-index">{index + 1}</span>
                        <div className="step-body">
                          <strong>{step.title}</strong>
                          <p>{step.detail}</p>
                          <dl className="step-meta">
                            <div>
                              <dt>去哪办</dt>
                              <dd>
                                {where}
                                {keyword && (
                                  <a className="step-map" href={amapSearchUrl(keyword, task.region)} target="_blank" rel="noreferrer">
                                    <MapPin size={12} aria-hidden="true" />在地图上找
                                  </a>
                                )}
                              </dd>
                            </div>
                            {step.materials.length > 0 && <div><dt>带什么</dt><dd>{step.materials.join("、")}</dd></div>}
                            {step.note && <div><dt>注意</dt><dd>{step.note}</dd></div>}
                          </dl>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}

            {task.guidance.riskNotes.length > 0 && (
              <div className="guidance-block risk-block">
                <h4><AlertTriangle size={15} aria-hidden="true" />需要您留意</h4>
                <ul>{task.guidance.riskNotes.map((note) => <li key={note}>{note}</li>)}</ul>
              </div>
            )}

            <div className="guidance-block">
              <h4>看完还有不清楚的</h4>
              <div className="guidance-actions">
                <button className={`small-action ${freeFor === "followup" ? "is-open" : ""}`} type="button" onClick={() => setFreeFor(freeFor === "followup" ? "none" : "followup")}>
                  我想继续追问
                </button>
              </div>

              {freeFor === "followup" && (
                <div className="follow-up-box">
                  <label htmlFor="followup-input">{example.followUp}</label>
                  <textarea
                    id="followup-input" maxLength={500}
                    value={followUpDraft}
                    onChange={(event) => setFollowUpDraft(event.target.value)}
                    placeholder="把想问的写在这里，系统只依据知识库回答，答不上来会直说。"
                  />
                  <div className="follow-up-actions">
                    <button className="primary-button" type="button" disabled={pending || !followUpDraft.trim()} onClick={() => submitFollowUp(followUpDraft)}>
                      <Send size={16} />提交追问
                    </button>
                  </div>
                </div>
              )}
            </div>

            {(task.guidance.replies ?? []).length > 0 && (
              <div className="guidance-block">
                <h4>追问记录</h4>
                <ul className="reply-list">
                  {(task.guidance.replies ?? []).map((reply) => (
                    <li className="reply-item" key={reply.id}>
                      <p className="reply-question"><strong>{reply.kind === "other" ? "补充说明" : "追问"}</strong>{reply.question}</p>
                      <p className="reply-answer">{reply.answer}</p>
                      {reply.citations.length > 0 && <small>依据：{reply.citations.join("；")}</small>}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="guidance-sources">
              <div>
                <strong>政策依据</strong>
                {task.guidance.citations.length
                  ? <ul>{task.guidance.citations.map((title) => <li key={title}>{title}</li>)}</ul>
                  : <p>没有可直接引用的政策条款，请核对适用范围。</p>}
                {(task.guidance.claims ?? []).length > 0 && (
                  <ClaimSources claims={task.guidance.claims} evidence={task.evidence} />
                )}
              </div>
              <div>
                <strong>官网核对</strong>
                {verification ? (
                  <>
                    <p role="status">{verification.note}</p>
                    {/* 只报“对上了什么”；没对上/没抓到的条数不再单独计数，避免整份指引看起来都没核对过。 */}
                    {(verification.consistent > 0 || verification.conflicting > 0) && (
                      <p className="verification-counts">
                        {verification.consistent > 0 && `与官网一致 ${verification.consistent} 条`}
                        {verification.consistent > 0 && verification.conflicting > 0 && "｜"}
                        {verification.conflicting > 0 && `与官网表述不一致 ${verification.conflicting} 条`}
                      </p>
                    )}
                  </>
                ) : (
                  <p>{task.guidance.web.note ?? "已依据政策库整理，可前往官网查阅原文。"}</p>
                )}
                {task.guidance.web.used && (
                  <ul>{task.guidance.web.results.map((item) => <li key={item.url}><a href={item.url} target="_blank" rel="noreferrer">{item.title}</a><span>{item.snippet}</span></li>)}</ul>
                )}
                <p>可前往对应官网查阅原文：</p>
                <ul className="official-links">
                  {officialLinks.map((item) => (
                    <li key={item.url}>
                      <a href={item.url} target="_blank" rel="noreferrer">
                        查看官方原文：{item.label}
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <p className="guidance-disclaimer">以上是办理指引，不是官方结论。金额、时限、资格以当地主管部门公布为准，正式办理前请先核实。</p>
            </>}
          </section>
        )}
      </section>

      <aside className="task-evidence">
        <div className="panel-heading"><div><span className="eyebrow">依据与材料</span><h2>政策依据</h2></div></div>
        <EvidenceList evidence={task?.evidence ?? []} />
        {!asking && task?.plan.length ? <article className="plan-card"><strong>步骤速览</strong><ol>{task.plan.map((item) => <li key={item}>{item}</li>)}</ol><div className="plan-actions"><button className="small-action" type="button" onClick={() => speak(task.plan.join("。"))}>{speaking ? <Square size={15} /> : <Volume2 size={15} />}语音播放</button>{!preferences.voiceGuide && <Link href="/onboarding">开启语音引导</Link>}</div></article> : null}
        {!asking && task?.status === "WAITING_CONFIRMATION" && (
          <article className="confirmation-card">
            <strong>办理前自查</strong>
            <p>下面几条请逐条看过。全部确认后，会生成一份可以打印的《办理前自查告知书》，办理时带在身边对照使用。</p>
            <ul className="confirm-list">
              {confirmItems.map((item) => (
                <li key={item}>
                  <label>
                    <input
                      type="checkbox"
                      checked={acknowledgedList.includes(item)}
                      disabled={Boolean(task.userConfirmed) || pending}
                      onChange={(event) => {
                        setAcknowledged((current) => event.target.checked
                          ? Array.from(new Set([...current, item]))
                          : current.filter((value) => value !== item));
                      }}
                    />
                    <span>{item}</span>
                  </label>
                </li>
              ))}
            </ul>
            {!allAcknowledged && !task.userConfirmed && (
              <small className="confirm-hint">还有 {confirmItems.length - acknowledgedList.length} 条没有确认。</small>
            )}
            <button
              className="small-action"
              disabled={pending || !allAcknowledged || Boolean(task.userConfirmed)}
              onClick={() => void run(confirmBeforeApplying)}
              type="button"
            >
              {task.userConfirmed ? "告知书已生成" : "确认并生成告知书"}
            </button>
            {task.userConfirmed && <Link href={`/result/${task.id}`}>查看并打印告知书</Link>}
          </article>
        )}
      </aside>

      {uploadOpen && <UploadDialog
        open={uploadOpen}
        expectedYear={task?.year || year}
        serviceType={task?.serviceType && task.serviceType !== "unknown" ? task.serviceType : serviceHint}
        onClose={() => setUploadOpen(false)}
        onComplete={(files, failures) => void handleUploaded(files, failures)}
      />}
    </div>
  );
}
