"use client";

import { useMemo, useState } from "react";
import { nextQuestions } from "@/lib/consultation";
import type { GuidanceAnswer, GuidanceQuestion } from "@/lib/ai/guidance";
import { guidanceExample } from "@/lib/ui/examples";

type Props = {
  message: string;
  serviceType: string;
  year?: string;
  questions: GuidanceQuestion[];
  previous?: GuidanceAnswer[];
  pending: boolean;
  submit: (answers: GuidanceAnswer[]) => void;
};

export function ConsultationWizard({ message, serviceType, year, questions, previous, pending, submit }: Props) {
  const [history, setHistory] = useState<GuidanceAnswer[]>([]);
  const [free, setFree] = useState(false);
  const [value, setValue] = useState("");
  const [note, setNote] = useState(previous?.find(a => a.question === "补充说明")?.answer ?? "");
  const context = useMemo(() => ({ message, serviceType, year, evidence: [] }), [message, serviceType, year]);
  // 保留模型新增的问题，但不把首轮规则题当成新题再次塞回已改变的分支。
  const remaining = useMemo(() => {
    if (!history.length) return questions;
    const initial = nextQuestions(context);
    const extra = questions.filter(q => !initial.some(item => item.question === q.question));
    return nextQuestions({ ...context, answered: history }, extra);
  }, [context, history, questions]);
  const current = history.length < 7 ? remaining[0] : undefined;
  const total = Math.min(7, history.length + remaining.length);
  const answered = history.filter(item => item.answer);
  const prior = previous?.find(a => a.question === current?.question)?.answer;
  const textOnly = !current?.options.length;

  function advance(answer: string) {
    if (!current || pending) return;
    setHistory([...history, { question: current.question, answer: answer.trim() }]);
    setValue("");
    setFree(false);
  }

  function back() {
    const last = history.at(-1);
    if (!last) return;
    setHistory(history.slice(0, -1));
    setValue(last.answer);
    setFree(Boolean(last.answer && !questions.find(q => q.question === last.question)?.options.includes(last.answer)));
  }

  return (
    <div className="guidance-block">
      <div className="wizard-head" aria-live="polite">
        <h4>先跟您确认 {total} 件事</h4>
        {current && <span className="wizard-progress">第 {history.length + 1} / {total} 题</span>}
      </div>
      <p className="guidance-hint">问题会随回答调整，不确定的可以跳过。</p>
      {answered.length > 0 && <div className="answer-chips" aria-label="已经选择的回答">
        {answered.map(a => <span key={a.question} className="answer-chip">{a.answer}</span>)}
      </div>}
      {current ? (
        <div className="question-card" key={current.question} aria-live="polite">
          <strong>{current.question}</strong>
          {current.why && <span className="question-why">为什么问：{current.why}</span>}
          {prior && <p>上次选择：{prior}</p>}
          {!textOnly && <div className="option-grid">
            {current.options.map(option => (
              <button key={option} type="button" className="option-button" disabled={pending} onClick={() => advance(option)}>
                <span className="option-text">{option}</span>
              </button>
            ))}
            <button type="button" className={`option-button option-other ${free ? "is-open" : ""}`} onClick={() => setFree(!free)}>其他（自己说）</button>
          </div>}
          {(textOnly || free) && <form className="option-free" onSubmit={event => { event.preventDefault(); if (value.trim()) advance(value); }}>
            <input disabled={pending} aria-label={textOnly ? current.question : "其他情况的说明"} value={value} maxLength={300}
              placeholder={current.examples[0] || "用一句话说明您的情况"} onChange={event => setValue(event.target.value)} />
            <button className="primary-button" type="submit" disabled={pending || !value.trim()}>确定</button>
          </form>}
        </div>
      ) : (
        <div className="wizard-finish">
          <label className="wizard-note-label" htmlFor="wizard-note">补充说明（选填）</label>
          <textarea id="wizard-note" className="wizard-note" value={note} maxLength={300} disabled={pending}
            placeholder={/奖学金/.test(message) ? "例如：想重点了解学院评分、推荐和公示异议流程。" : guidanceExample(serviceType).supplement}
            onChange={event => setNote(event.target.value)} />
        </div>
      )}
      <div className="wizard-actions">
        {history.length > 0 && <button type="button" className="small-action" disabled={pending} onClick={back}>上一题</button>}
        {current ? <button type="button" className="small-action" disabled={pending} onClick={() => advance("")}>跳过这题</button> : <>
          <button type="button" className="primary-button" disabled={pending} onClick={() => submit(note.trim() ? [...answered, { question: "补充说明", answer: note.trim() }] : answered)}>生成办理方案</button>
          <button type="button" className="small-action" disabled={pending} onClick={() => submit(answered)}>跳过补充</button>
        </>}
      </div>
    </div>
  );
}
