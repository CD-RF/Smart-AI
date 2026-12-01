import Link from "next/link";
import { PolicyDrafts } from "@/components/policy-drafts";

/**
 * 核验草稿审核页：单独一条路由，公共政策资料库保持只读、无管理入口。
 * 写操作仍需 ADMIN_TOKEN，页面本身不提供任何默认口令。
 */
export default function PolicyDraftsPage() {
  return (
    <main className="main">
      <div className="policy-browser">
        <Link className="policy-back" href="/admin/policies">← 返回政策资料库</Link>
        <PolicyDrafts />
      </div>
    </main>
  );
}
