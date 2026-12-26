import { NextResponse } from "next/server";
import { authErrorResponse, clientMeta, NO_STORE_HEADERS } from "@/lib/auth/http";
import { createWechatQr } from "@/lib/auth/wechat-login";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const result = await createWechatQr(request, clientMeta(request));
    return NextResponse.json({ ok: true, ...result }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return authErrorResponse(error);
  }
}
