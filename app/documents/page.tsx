import Link from "next/link";
import { DocumentParser } from "@/components/document-parser";
import { PrivacyNotice } from "@/components/privacy-notice";

export default function DocumentsPage() {
  return (
    <main className="main">
      <Link href="/">← 返回首页</Link>
      <section className="compose" style={{ marginTop: 28 }}>
        <span className="eyebrow">材料解析</span>
        <h1 style={{ fontSize: 30 }}>上传并解析材料</h1>
        <p className="intro-copy">
          手里有通知单、申请表或证件照片，可以直接传上来。系统会读出上面的关键信息，按事项核对材料是否齐全、还缺哪几样，再告诉您下一步怎么做。文件只用于本次识别，不会被保存。
        </p>
        <p className="notice">
          识别在本站完成，不会把文件交给第三方；核对报告只用于自查，不代替官方审核。
        </p>
        <PrivacyNotice />
        <DocumentParser />
      </section>
    </main>
  );
}
