import { sessionCookie } from "@/lib/security/session";
import { NextResponse } from "next/server";
import { NO_STORE_HEADERS } from "@/lib/auth/http";
import {
  clearAuthCookie,
  readAuthToken,
  resolveAuthSession,
  revokeAuthSession,
} from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const token = readAuthToken(request);
  if (token) {
    try {
      const session = await resolveAuthSession(token);
      await revokeAuthSession(token);
      if (session) {
        console.info(`[auth] 用户退出登录 userId=${session.user.id}`);
      }
    } catch (error) {
      // 即使数据库暂时不可用，也要清掉浏览器 Cookie；服务端会话到期后自动失效。
      console.warn("[auth] 退出登录时撤销服务端会话失败", error instanceof Error ? error.message : error);
    }
  }
  const response = NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  response.cookies.delete(sessionCookie);
  return clearAuthCookie(response, request);
}
