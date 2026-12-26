import { NextResponse } from "next/server";
import { authErrorResponse, clientMeta, NO_STORE_HEADERS } from "@/lib/auth/http";
import { applyAuthCookie } from "@/lib/auth/session";
import { pollWechatLogin } from "@/lib/auth/wechat-login";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATUS_CODE: Record<string, number> = { pending: 200, confirmed: 200, expired: 200, used: 200, invalid: 200 };

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const result = await pollWechatLogin(searchParams.get("state"), searchParams.get("ticket"), clientMeta(request));
    if (result.status === "confirmed") {
      const response = NextResponse.json(
        { ok: true, status: "confirmed", user: result.user },
        { status: STATUS_CODE.confirmed, headers: NO_STORE_HEADERS },
      );
      return applyAuthCookie(response, request, result.token, result.maxAgeSeconds);
    }
    return NextResponse.json(
      { ok: true, status: result.status, ...(result.status === "pending" ? { expiresAt: result.expiresAt } : {}) },
      { status: STATUS_CODE[result.status] ?? 200, headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
