import { redirect } from "next/navigation";

/**
 * 政策资料库是面向公众的功能，对外地址改为 /policies。
 * 旧地址保留跳转，避免历史链接与收藏失效。
 */
export default function LegacyPolicyLibraryPage() {
  redirect("/policies");
}
