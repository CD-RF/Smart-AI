import { NextResponse } from "next/server";
import { authErrorResponse, clientMeta, NO_STORE_HEADERS, readJsonBody } from "@/lib/auth/http";
import { loginWithPassword } from "@/lib/auth/service";
import { applyAuthCookie } from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readJsonBody(request);
    const result = await loginWithPassword(
      { account: body.account ?? body.phone, password: body.password, remember: body.remember },
      clientMeta(request),
    );
    const response = NextResponse.json({ ok: true, user: result.user }, { headers: NO_STORE_HEADERS });
    return applyAuthCookie(response, request, result.token, result.maxAgeSeconds);
  } catch (error) {
    return authErrorResponse(error);
  }
}
