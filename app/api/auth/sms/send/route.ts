import { NextResponse } from "next/server";
import { authErrorResponse, clientMeta, NO_STORE_HEADERS, readJsonBody } from "@/lib/auth/http";
import { requestSmsCode } from "@/lib/auth/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readJsonBody(request);
    const result = await requestSmsCode({ phone: body.phone, purpose: body.purpose }, clientMeta(request));
    return NextResponse.json({ ok: true, ...result }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return authErrorResponse(error);
  }
}
