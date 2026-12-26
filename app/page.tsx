import Link from "next/link";
import { ArrowRight, HeartHandshake, Landmark, ShieldCheck, Accessibility, BookOpenCheck } from "lucide-react";
import { StartTask } from "@/components/start-task";
import { PrivacyNotice } from "@/components/privacy-notice";
import { UserMenu } from "@/components/user-menu";
import { requirePageUser } from "@/lib/auth/guard";

// 首页必须登录后访问，且页头账号信息依赖当前会话，不做静态缓存。
export const dynamic = "force-dynamic";

const services = [
  { key: "medical", title: "城乡居民医保", description: "参保、缴费与常见问题", icon: HeartHandshake, tone: "tone-green" },
  { key: "student", title: "高校学生资助", description: "奖助学金、贷款与学校通知", icon: Landmark, tone: "tone-blue" },
  { key: "elderly", title: "老年与残障服务", description: "补贴申领、材料准备与办理路径", icon: Accessibility, tone: "tone-orange" },
];

export default async function HomePage() {
  const user = await requirePageUser("/");
  return (
    <div className="shell">
      <a className="skip-link" href="#main">跳到主要内容</a>
      <header className="topbar">
        <Link className="brand" href="/" aria-label="Smart AI 明白办首页">
          <span className="brand-mark"><BookOpenCheck size={21} aria-hidden="true" /></span>
          <span className="brand-name">明白办<span className="brand-caption">Smart AI · 公共服务助手</span></span>
        </Link>
        <nav className="nav" aria-label="主导航">
          <Link href="/demo">常见情况</Link>
          <Link href="/documents">材料解析</Link>
          <Link href="/onboarding">无障碍设置</Link>
          <Link href="/policies">政策资料</Link>
        </nav>
        <div className="header-actions">
          <UserMenu initialUser={user} />
          <Link className="icon-button" href="/onboarding" aria-label="无障碍偏好设置" title="无障碍偏好设置">
            <Accessibility size={19} aria-hidden="true" />
          </Link>
        </div>
      </header>
      <main className="main" id="main">
        <section className="welcome-desk" aria-labelledby="welcome-title">
          <h1 id="welcome-title">把事情说清楚，<br />把办理步骤弄明白。</h1>
          <p>写下您遇到的事。我们会先问清关键情况，再列出步骤、材料和政策来源。</p>
        </section>
        <section className="intake" aria-label="创建办理任务">
          <div className="compose">
            <div className="compose-head"><h2>您想办什么事？</h2><span>文字、语音或材料</span></div>
            <StartTask />
          </div>
          <aside className="desk-samples">
            <h2>从一个例子开始</h2>
            <Link href="/task/new?scenario=medical&sample=1">帮父亲缴医保 <ArrowRight size={16} /></Link>
            <Link href="/task/new?scenario=student&sample=review">了解校级奖学金评审 <ArrowRight size={16} /></Link>
            <Link href="/task/new?scenario=elderly&sample=1">替老人准备护理补贴材料 <ArrowRight size={16} /></Link>
          </aside>
        </section>
        <section className="desk-index" aria-labelledby="services-title">
          <h2 id="services-title">按事项咨询</h2>
          <div>{services.map(({ key, title, description, icon: Icon }) => (
            <Link href={`/task/new?scenario=${key}`} key={key} aria-label={`开始办理咨询：${title}`}>
              <Icon size={23} aria-hidden="true" /><span><strong>{title}</strong><small>{description}</small></span><ArrowRight size={17} />
            </Link>
          ))}</div>
        </section>
        <div className="desk-footnote"><ShieldCheck size={20} aria-hidden="true" />
          <p>请先遮挡个人信息。咨询内容可能交由已启用的模型处理，任务保留 24 小时。系统提供办理指引，资格与费用以官方答复为准。</p>
        </div>
        <details className="privacy-details"><summary>上传前如何保护个人信息？</summary>
          <PrivacyNotice />
        </details>
        <footer className="footer">
          <span>Smart AI · 明白办</span>
          <span>办理指引仅供参考，正式办理请以主管部门口径为准</span>
        </footer>
      </main>
    </div>
  );
}
