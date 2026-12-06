import Link from "next/link";
import { TaskWorkspace } from "@/components/task-workspace";
import { ownedTask } from "@/lib/demo-data";
import { cookies } from "next/headers";
import { sessionCookie } from "@/lib/security/session";

export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const task = ownedTask(id, (await cookies()).get(sessionCookie)?.value);
  if (!task) {
    return (
      <main className="main">
        <h1>这次咨询已经失效</h1>
        <p>咨询记录会在 24 小时后自动清理；如果换了浏览器或设备打开，也会看不到原来的记录。重新开始一次即可。</p>
        <Link className="primary-button" href="/task/new">重新开始</Link>
      </main>
    );
  }
  return <main className="main"><Link href="/">← 返回首页</Link><TaskWorkspace initialTask={task} /></main>;
}
