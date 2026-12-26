import { BookOpenText, CheckCircle2, CircleDashed, ChevronDown, FileSearch } from "lucide-react";
import type { Guidance } from "@/lib/ai/guidance";
import { providerLabel } from "@/lib/ui/providers";

export function AiWorkflowCard({ guidance }: { guidance: Guidance }) {
  const { agentTrace: trace, quality, web } = guidance;
  const retrieval = quality?.retrieval;
  const verification = web.verification;
  const scope = quality?.coverage === "local" ? "含地区条目" : quality?.coverage === "national" ? "全国口径" : "待核实";
  const status = verification?.conflicting ? "原文有差异" : verification?.consistent ? `${verification.consistent} 条与原文相符` : scope;
  return (
    <details className="ai-workflow-card">
      <summary>
        <FileSearch size={17} aria-hidden="true" />
        <span>检索与核验记录</span>
        <span className={verification?.conflicting ? "needs-review" : ""}>{status}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <div className="ai-workflow-body">
        <ol className="workflow-track" aria-label="AI 工作流状态">
          {trace?.workflow?.map(item => (
            <li className={`workflow-step workflow-${item.status}`} key={item.id}>
              {item.status === "done"
                ? <CheckCircle2 size={16} aria-hidden="true" />
                : item.status === "skipped" && item.id === "verify"
                  ? <BookOpenText size={16} aria-hidden="true" />
                  : <CircleDashed size={16} aria-hidden="true" />}
              <strong>{item.label}</strong>
              <span>{item.status === "failed" ? "未完成 · " : ""}{item.detail}</span>
            </li>
          ))}
        </ol>
        <p>{guidance.questions.length ? "问题整理" : "方案整理"}：{providerLabel(guidance.generatedBy)}{web.school?.provider || web.provider ? ` · 检索服务：${web.school?.provider || web.provider}` : ""}</p>
        {quality && <p>政策库 {quality.localEvidence} 条，官网线索 {quality.webEvidence} 条。{retrieval?.vector ? "关键词与向量召回" : "关键词召回"}{retrieval?.rerank ? "，已语义重排" : ""}。</p>}
        {trace?.skills?.length > 0 && <p>共调用 {trace.toolCalls} 次工具，包括{trace.skills.map(name => ({policy_search:"查找条目",policy_get:"读取摘要",policy_coverage:"检查地区范围",web_verify:"核对原文",school_policy_search:"查询学校官网"}[name] ?? "其他查询")).join("、")}。</p>}
        {trace?.aborted && <p>部分能力未能使用，已切换到可用渠道。请以原文及经办部门答复为准。</p>}
        {quality && <p>{quality.safetyChecks.join("。")}</p>}
      </div>
    </details>
  );
}
