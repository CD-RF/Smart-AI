import Link from "next/link";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export default function PreviewPage() {
  if (process.env.SMART_AI_LOCAL_PREVIEW !== "true") notFound();
  const sample = "脱敏测试样例\n材料名称：［遮挡］\n本文件没有姓名、学号或申请记录。";
  return (
    <main className="main">
      <section className="task-center aid-lookup">
        <h1>明白办本机验收</h1>
        <ol>
          <li><Link href="/task/new?scenario=student&sample=notice">查助学金通知：区分公示与申请通知</Link></li>
          <li><Link href="/task/new?scenario=student&sample=checklist">查助学金通知：材料自查与打印</Link></li>
          <li><a href={`data:text/plain;charset=utf-8,${encodeURIComponent(sample)}`} download="脱敏申请表样例.txt">下载脱敏样例</a></li>
        </ol>
      </section>
    </main>
  );
}
