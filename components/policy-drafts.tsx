"use client";

import { useCallback, useEffect, useState } from "react";
import { ExternalLink, ShieldCheck } from "lucide-react";

type Draft = {
  id: string;
  title: string;
  region: string;
  serviceType: string;
  quote: string;
  sourceUrl: string;
  claim: string | null;
  verdict: "consistent" | "conflicting" | "unverified";
  confidence: number;
  createdAt: string;
};

const SERVICE_LABEL: Record<string, string> = {
  medical_insurance: "社保缴纳",
  student_aid: "高校助学金",
  elderly_disability_service: "老年与残障",
};

const VERDICT_TEXT: Record<Draft["verdict"], string> = {
  consistent: "官网一致（本地未收录）",
  conflicting: "官网与本地不一致",
  unverified: "未核验",
};

/**
 * 核验待入库：联网核验命中的官方原文先落在这里，人工审核后才进政策库。
 * 写操作需要 ADMIN_TOKEN，与政策库写接口共用口令，页面上不落任何存储。
 */
export function PolicyDrafts() {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [token, setToken] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/policies/drafts", { cache: "no-store" });
      const data = await response.json() as { drafts?: Draft[] };
      setDrafts(data.drafts ?? []);
    } catch {
      setNotice("读取核验草稿失败，请稍后重试。");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function review(id: string, action: "adopt" | "reject") {
    if (!token.trim()) {
      setNotice("请先填写管理员口令，再执行入库操作。");
      return;
    }
    setBusy(id);
    try {
      const response = await fetch("/api/policies/drafts", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-token": token.trim() },
        body: JSON.stringify({ id, action }),
      });
      const data = await response.json() as { message?: string; error?: string };
      if (!response.ok) {
        setNotice(data.error === "UNAUTHORIZED" ? "口令不正确。" : data.message ?? "操作未完成。");
        return;
      }
      setNotice(data.message ?? "已处理。");
      await load();
    } catch {
      setNotice("网络异常，操作未完成。");
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="policy-drafts" aria-labelledby="drafts-heading">
      <h2 id="drafts-heading">核验待入库</h2>
      <p className="policy-drafts-note">
        联网核验命中的官方原文会先停在这里。确认原文无误后再入库，系统不会自动改写政策库。
      </p>

      <label className="policy-drafts-token">
        <span>管理员口令</span>
        <input
          type="password"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          placeholder="与 ADMIN_TOKEN 一致，仅本次输入有效"
          autoComplete="off"
        />
      </label>

      <p role="status" className="policy-drafts-status">{loading ? "正在读取…" : drafts.length ? `待处理 ${drafts.length} 条` : "暂无待入库草稿。"}{notice ? `｜${notice}` : ""}</p>

      <div className="policy-list">
        {drafts.map((draft) => (
          <article className="policy-card" key={draft.id}>
            <div className="policy-card-top">
              <span className="policy-tag tone-orange">{VERDICT_TEXT[draft.verdict]}</span>
              <span className="policy-region">{draft.region || "全国"}</span>
              <span className="policy-region">{SERVICE_LABEL[draft.serviceType] ?? draft.serviceType}</span>
            </div>
            <h3>{draft.title}</h3>
            <p>{draft.quote}</p>
            {draft.claim && <small className="policy-drafts-claim">本地条目原文：{draft.claim}</small>}
            <div className="policy-card-foot">
              <span>{draft.createdAt.slice(0, 10)} 抓取｜置信度 {draft.confidence.toFixed(2)}</span>
              <a className="policy-source" href={draft.sourceUrl} target="_blank" rel="noreferrer">
                查看官网原文
                <ExternalLink size={16} aria-hidden="true" />
              </a>
            </div>
            <div className="policy-drafts-actions">
              <button className="primary-button" type="button" disabled={busy === draft.id} onClick={() => void review(draft.id, "adopt")}>
                <ShieldCheck size={16} aria-hidden="true" />审核通过并入库
              </button>
              <button className="small-action" type="button" disabled={busy === draft.id} onClick={() => void review(draft.id, "reject")}>
                丢弃
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
