import { NextResponse } from "next/server";
import { authErrorResponse, clientMeta, NO_STORE_HEADERS, readJsonBody } from "@/lib/auth/http";
import { loginWithCode } from "@/lib/auth/service";
import { applyAuthCookie } from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readJsonBody(request);
    const result = await loginWithCode(
      { phone: body.phone, code: body.code, remember: body.remember },
      clientMeta(request),
    );
    const response = NextResponse.json(
      { ok: true, user: result.user, isNewUser: result.isNewUser },
      { headers: NO_STORE_HEADERS },
    );
    return applyAuthCookie(response, request, result.token, result.maxAgeSeconds);
  } catch (error) {
    return authErrorResponse(error);
  }
}
