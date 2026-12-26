import { NextResponse } from "next/server";
import { authErrorResponse, clientMeta, NO_STORE_HEADERS, readJsonBody } from "@/lib/auth/http";
import { checkUsernameAvailability } from "@/lib/auth/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 用户名查重：校验格式并查询数据库中是否已被占用，按 IP 限流防止批量探测。 */
export async function POST(request: Request) {
  try {
    const body = await readJsonBody(request);
    const result = await checkUsernameAvailability({ username: body.username }, clientMeta(request));
    return NextResponse.json({ ok: true, ...result }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return authErrorResponse(error);
  }
}
