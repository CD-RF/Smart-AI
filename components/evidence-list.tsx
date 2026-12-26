import { useState } from "react";
import { ArrowUpRight, BookOpenText, ChevronDown } from "lucide-react";
import type { PolicyEvidence } from "@/lib/rag/types";
import type { GuidanceClaim } from "@/lib/ai/guidance";
import { cleanPolicyQuote, cleanPolicyTitle } from "@/lib/policies/display";

export function EvidenceList({ evidence }: { evidence: PolicyEvidence[] }) {
  const [all, setAll] = useState(false);
  if (!evidence.length) return <p className="empty-panel">识别事项后，您可以在这里核对政策原文。没有适用依据时，系统不会给出确定结论。</p>;
  return <section className="evidence-list" aria-label="政策来源">
    {evidence.map((item, index) => {
      const check = item.verification;
      if (index > 1 && !all && check?.verdict !== "conflicting") return null;
      return <details className="evidence-card"
        key={item.policyId} id={`source-${item.policyId}`} open={index === 0 || check?.verdict === "conflicting"}>
        <summary className="evidence-title"><span>{index + 1}.</span> {cleanPolicyTitle(item.title)}<ChevronDown size={15} aria-hidden="true" /></summary>
        <p>{cleanPolicyQuote(item.quote, 240, item.title)}</p>
        <small>{item.region || "地区未注明"}{item.effectiveAt ? ` · ${item.effectiveAt.slice(0, 10)} 起` : ""}{item.expiredAt ? ` · ${item.expiredAt.slice(0, 10)} 截止` : ""}</small>
        <small>{item.applicabilityReason}</small>
        {check && <div className={`verify-badge verify-${check.verdict}`}>
          <strong>{check.verdict === "consistent" ? "原文相符" : check.verdict === "conflicting" ? "存在差异，需核实" : "未能核实"}</strong>
          <span>{check.note}</span>
          {check.sources.map(site => <a href={site.url} target="_blank" rel="noreferrer" key={site.url}>{site.snippet} · {site.retrievedAt.slice(0, 10)} 原文</a>)}
        </div>}
        {/^https?:\/\//i.test(item.sourceUrl) && <a href={item.sourceUrl} target="_blank" rel="noreferrer">查看来源 <ArrowUpRight size={13} aria-hidden="true" /></a>}
      </details>;
    })}
    {evidence.length > 2 && <button className="link-action" type="button" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "收起其他条目" : `查看全部 ${evidence.length} 条依据`}</button>}
  </section>;
}

export function ClaimSources({ claims, evidence }: { claims: GuidanceClaim[]; evidence: PolicyEvidence[] }) {
  return <ul className="claim-list">{claims.map((claim, index) => {
    const refs = evidence.filter(e => claim.citeIds.includes(e.policyId) && e.verification?.verdict !== "conflicting");
    return refs.length ? <li key={index}>{claim.text}
      {refs.map(item => <details key={item.policyId}><summary><BookOpenText size={14} aria-hidden="true" />{cleanPolicyTitle(item.title)}</summary>
        <blockquote>{cleanPolicyQuote(item.quote, 320, item.title)}</blockquote>
        {/^https?:\/\//i.test(item.sourceUrl) && <a href={item.sourceUrl} target="_blank" rel="noreferrer">打开政策来源</a>}
      </details>)}
    </li> : null;
  })}</ul>;
}
