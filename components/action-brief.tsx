"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Volume2, Square, PhoneCall } from "lucide-react";
import type { DemoTask } from "@/lib/demo-data";
import type { ParsedMaterial } from "./upload-dialog";
import { materialMatches, prepareCall } from "@/lib/ui/brief";

type Props = { task: DemoTask; files: ParsedMaterial[]; speak: (text: string) => void; speaking: boolean };

export function ActionBrief({ task, files, speak, speaking }: Props) {
  const guide = task.guidance!;
  const items = Array.from(new Set(guide.materials.map(item => item.trim()).filter(Boolean)));
  const key = `smart-ai:check:${task.id}`;
  const [done, setDone] = useState<number[]>([]);
  const [copyState, setCopyState] = useState("");
  const [simple, setSimple] = useState(false);
  const texts = files.map(file => file.text || file.report.checks.filter(check => check.hit).map(check => check.label).join("、"));
  const missing = items.filter((_, i) => !done.includes(i));
  const script = prepareCall(task, missing);
  const spoken = (guide.scopeNotice ?? "") + guide.steps.map((step, i) => `第${i + 1}步，${step.title}。${simple ? "" : step.detail}。${step.where}。`).join(" ");
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
      if (saved?.revision === guide.updatedAt && Array.isArray(saved.done)) setDone(saved.done);
    } catch { /* 存储不可用时仍可手动核对。 */ }
  }, [key, guide.updatedAt]);

  function change(i: number) {
    const next = done.includes(i) ? done.filter(value => value !== i) : [...done, i];
    setDone(next);
    setCopyState("");
    try { sessionStorage.setItem(key, JSON.stringify({ revision: guide.updatedAt, done: next })); } catch { /* 仅保留本页状态 */ }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(script); setCopyState("已复制，请核对后再发送。"); }
    catch { setCopyState("未能复制，请选中上方文字手动复制。"); }
  }
  return <section className="action-brief" aria-label="随身办理清单">
    <div className="brief-heading"><h4>先做这一步</h4>
      <button className="link-action" type="button" onClick={() => speak(spoken)}>{speaking ? <Square size={15} /> : <Volume2 size={17} />}{speaking ? "停止朗读" : "朗读步骤"}</button>
    </div>
    <p className="first-move">{guide.steps[0].title}</p>
    <p>{guide.steps[0].where} · {guide.steps[0].detail}</p>
    <button type="button" className="link-action" aria-pressed={simple} onClick={() => setSimple(!simple)}>{simple ? "收起简明版" : "查看简明版"}</button>
    {simple && <ol className="brief-route">{guide.steps.map((step,i) => <li key={i}>{step.title} · {step.where}</li>)}</ol>}
    {!!items.length && <fieldset>
      <legend>出发前核对材料</legend>
      <div className="check-count" aria-live="polite">本人已确认 {items.length - missing.length} / {items.length} 项</div>
      <progress value={items.length - missing.length} max={items.length} aria-label="材料自查进度" />
      {items.map((label,i) => <label key={label}>
        <input type="checkbox" checked={done.includes(i)} onChange={() => change(i)} />
        <span>{label}{!done.includes(i) && materialMatches(label, texts) && <small>文件中提到，请核实是否已备</small>}</span>
      </label>)}
    </fieldset>}
    <details className="call-brief">
      <summary><PhoneCall size={16} aria-hidden="true" /> 给窗口或学校打电话时这样问</summary>
      <p>{script}</p>
      <button className="small-action" type="button" onClick={() => void copy()}>{copyState.startsWith("已") ? <Check size={15} /> : <Copy size={15} />}复制咨询提纲</button>
      <span role="status">{copyState}</span>
    </details>
  </section>;
}
