import Link from "next/link";
import { cookies } from "next/headers";
import { CheckCircle2 } from "lucide-react";
import { ownedTask } from "@/lib/demo-data";
import { sessionCookie } from "@/lib/security/session";
import { PrintButton } from "@/components/print-button";
import { cleanPolicyQuote, cleanPolicyTitle } from "@/lib/policies/display";

const MATERIALS: Record<string, string[]> = {
  medical_insurance: ["身份证或医保电子凭证", "户口簿（按当地要求）", "参保登记所需的其他材料"],
  student_aid: ["学生证或在读证明", "家庭经济困难认定材料", "申请表及学校要求的佐证材料"],
  elderly_disability_service: ["身份证、户口簿", "残疾人证或老年人能力评估材料", "补贴申请表及当地要求的证明"],
};

const SERVICE_LABEL: Record<string, string> = {
  medical_insurance: "城乡居民医保",
  student_aid: "高校学生资助",
  elderly_disability_service: "老年与残障服务",
  unknown: "公共服务事项",
};

function dateText(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

/** 网站文章型的“自查告知书”：用户打印后带去窗口，一条一条对照。 */
export default async function ResultPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const task = ownedTask(id, (await cookies()).get(sessionCookie)?.value);
  if (!task) {
    return (
      <main className="main">
        <h1>这份告知书已经失效</h1>
        <p>咨询记录会在 24 小时后自动清理。重新开始一次，就能生成新的告知书。</p>
        <Link className="primary-button" href="/task/new">重新开始</Link>
      </main>
    );
  }

  if (!task.userConfirmed || !task.guidance?.steps.length || !task.evidence.length) {
    return <main className="main"><h1>请先完成办理前自查</h1><Link className="primary-button" href={`/task/${task.id}`}>返回工作台</Link></main>;
  }
  const materials = task.guidance?.materials?.length ? task.guidance.materials : (MATERIALS[task.serviceType] ?? ["以当地官方材料清单为准"]);
  const steps = task.guidance?.steps ?? [];
  const acknowledged = task.acknowledgedRisks ?? [];
  const issuedAt = dateText(task.confirmedAt ?? task.createdAt);
  const docNo = task.id.replace("demo_", "").slice(0, 8).toUpperCase();

  return (
    <main className="main">
      <Link className="doc-back" href={`/task/${task.id}`}>← 返回工作台</Link>

      <article className="guide-doc">
        <header className="guide-doc-head">
          <span className="eyebrow">办理前自查告知书</span>
          <h1>{task.title}</h1>
          <p className="guide-doc-meta">
            {SERVICE_LABEL[task.serviceType] ?? "公共服务事项"}
            {task.region ? ` · ${task.region}` : ""}
            {task.year ? ` · ${task.year} 年度` : ""}
            {issuedAt ? ` · 生成于 ${issuedAt}` : ""}
            {docNo ? ` · 编号 ${docNo}` : ""}
          </p>
        </header>

        {task.guidance.scopeNotice && <p className="guide-doc-warn">{task.guidance.scopeNotice}</p>}
        <section className="guide-doc-section">
          <h2>一、我已确认的事项</h2>
          {acknowledged.length ? (
            <ul className="guide-doc-checks">
              {acknowledged.map((item) => (
                <li key={item}>
                  <CheckCircle2 size={16} aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p>还没有逐条确认记录。建议回到工作台完成确认，再到窗口办理时逐条对照。</p>
          )}
        </section>

        <section className="guide-doc-section">
          <h2>二、需要带的材料</h2>
          <ul className="guide-doc-materials">
            {materials.map((item) => (
              <li key={item}><span className="guide-doc-box" aria-hidden="true" />{item}</li>
            ))}
          </ul>
          <p className="guide-doc-note">材料清单为常见项，具体以当地窗口或学校资助中心的要求为准。</p>
        </section>

        <section className="guide-doc-section">
          <h2>三、办理顺序</h2>
          {steps.length ? (
            <ol className="guide-doc-steps">
              {steps.map((step, index) => (
                <li key={`${step.title}-${index}`}>
                  <strong>{index + 1}. {step.title}</strong>
                  <p>{step.detail}</p>
                  <dl>
                    {step.where?.trim() && <div><dt>去哪办</dt><dd>{step.where}</dd></div>}
                    {step.materials.length > 0 && <div><dt>带什么</dt><dd>{step.materials.join("、")}</dd></div>}
                    {step.note && <div><dt>注意</dt><dd>{step.note}</dd></div>}
                  </dl>
                </li>
              ))}
            </ol>
          ) : task.plan.length ? (
            <ol className="guide-doc-steps">
              {task.plan.map((item) => <li key={item}><strong>{item}</strong></li>)}
            </ol>
          ) : (
            <p>还没有可用的办理顺序。回到工作台补充地区和事项后，会按政策条目重新整理。</p>
          )}
        </section>

        <section className="guide-doc-section">
          <h2>四、依据的政策</h2>
          {task.evidence.length ? (
            <ul className="guide-doc-evidence">
              {task.evidence.map((item) => (
                <li key={item.policyId ?? item.title}>
                  <a href={item.sourceUrl} target="_blank" rel="noreferrer">{cleanPolicyTitle(item.title)}</a>
                  <small>{item.region ?? "全国"}{item.section ? ` · ${item.section}` : ""}</small>
                  <p>{cleanPolicyQuote(item.quote, 240, item.title)}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p>本次没有可直接引用的政策条目，上述步骤仅为通用办理路径，请以窗口答复为准。</p>
          )}
        </section>

        <footer className="guide-doc-foot">
          <p>本告知书由 Smart AI 依据公开政策摘要整理，用于办理前自查，不是官方结论，也不能代替窗口受理。金额、时限、资格以当地主管部门公布为准。</p>
          <p>如需人工帮助，可拨打当地政务服务热线 <strong>12345</strong>，医保事项可拨 <strong>12393</strong>。</p>
          <div className="guide-doc-actions">
            <PrintButton />
            <Link className="doc-back" href={`/task/${task.id}`}>回到工作台修改信息</Link>
          </div>
        </footer>
      </article>
    </main>
  );
}
