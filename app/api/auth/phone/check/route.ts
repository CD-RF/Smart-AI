import { NextResponse } from "next/server";
import { authErrorResponse, clientMeta, NO_STORE_HEADERS, readJsonBody } from "@/lib/auth/http";
import { checkPhoneAvailability } from "@/lib/auth/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 手机号核验：格式/号段、数据库是否已注册，以及可选的运营商号码状态检测。 */
export async function POST(request: Request) {
  try {
    const body = await readJsonBody(request);
    const result = await checkPhoneAvailability(
      { phone: body.phone, purpose: body.purpose },
      clientMeta(request),
    );
    return NextResponse.json({ ok: true, ...result }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return authErrorResponse(error);
  }
}
