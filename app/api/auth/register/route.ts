import { NextResponse } from "next/server";
import { authErrorResponse, clientMeta, NO_STORE_HEADERS, readJsonBody } from "@/lib/auth/http";
import { registerAccount } from "@/lib/auth/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readJsonBody(request);
    const result = await registerAccount(
      {
        phone: body.phone,
        username: body.username,
        code: body.code,
        password: body.password,
        confirmPassword: body.confirmPassword,
        agree: body.agree,
      },
      clientMeta(request),
    );
    // 注册成功后不自动签发会话：前端会切到密码登录并自动填入用户名。
    return NextResponse.json({ ok: true, user: result.user }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return authErrorResponse(error);
  }
}
