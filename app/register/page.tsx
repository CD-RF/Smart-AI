import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthView } from "@/components/auth/auth-view";
import { getCurrentUser } from "@/lib/auth/session";
import { safeNextPath } from "@/lib/auth/validation";

export const metadata: Metadata = {
  title: "注册账号 | Smart AI 明白办",
  description: "使用手机号注册 Smart AI 明白办账号，注册成功后将自动登录。",
};

export const dynamic = "force-dynamic";

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const params = await searchParams;
  const next = safeNextPath(Array.isArray(params.next) ? params.next[0] : params.next);
  const user = await getCurrentUser();
  if (user) redirect(next);
  return <AuthView initialMode="register" next={next} />;
}
