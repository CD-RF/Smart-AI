import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthView } from "@/components/auth/auth-view";
import { getCurrentUser } from "@/lib/auth/session";
import { safeNextPath } from "@/lib/auth/validation";

export const metadata: Metadata = {
  title: "登录 | Smart AI 明白办",
  description: "登录 Smart AI 明白办账号，支持手机短信验证码、密码与微信扫码登录。",
};

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const params = await searchParams;
  const next = safeNextPath(Array.isArray(params.next) ? params.next[0] : params.next);
  const user = await getCurrentUser();
  if (user) redirect(next);
  return <AuthView initialMode="code" next={next} />;
}
