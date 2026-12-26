import { NextResponse } from "next/server";
import { AuthError } from "./errors";

export const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

/** 取客户端 IP：公网部署时由 Caddy / Nginx 写入 X-Forwarded-For。 */
export function clientMeta(request: Request): { ip: string; userAgent: string } {
  const forwarded = request.headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  const ip = first || request.headers.get("x-real-ip")?.trim() || "unknown";
  return {
    ip: ip.slice(0, 64),
    userAgent: (request.headers.get("user-agent") ?? "").slice(0, 255),
  };
}

export async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await request.json();
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // 交给下方统一报错
  }
  throw new AuthError(400, "invalid_request", "请求格式不正确，请刷新页面后重试。");
}

const UNAVAILABLE_DB_CODES = new Set([
  "ECONNREFUSED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EHOSTUNREACH",
  "ECONNRESET",
  "PROTOCOL_CONNECTION_LOST",
  "ER_ACCESS_DENIED_ERROR",
  "ER_BAD_DB_ERROR",
  "ER_NO_SUCH_TABLE",
  "ER_CON_COUNT_ERROR",
  "POOL_CLOSED",
]);

/** 把业务错误与基础设施错误统一转换为 JSON 响应，避免把 SQL / 堆栈暴露给前端。 */
export function authErrorResponse(error: unknown): NextResponse {
  if (error instanceof AuthError) {
    const headers: Record<string, string> = { ...NO_STORE_HEADERS };
    if (error.retryAfter) headers["Retry-After"] = String(error.retryAfter);
    return NextResponse.json(
      {
        ok: false,
        code: error.code,
        message: error.message,
        ...(error.field ? { field: error.field } : {}),
        ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}),
      },
      { status: error.status, headers },
    );
  }

  const code = (error as { code?: string } | null)?.code;
  if (code && UNAVAILABLE_DB_CODES.has(code)) {
    console.error("[auth] 账号数据库不可用", code);
    return NextResponse.json(
      { ok: false, code: "service_unavailable", message: "账号服务暂时不可用，请稍后重试。" },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  console.error("[auth] 未预期的认证错误", error);
  return NextResponse.json(
    { ok: false, code: "server_error", message: "服务暂时不可用，请稍后重试。" },
    { status: 500, headers: NO_STORE_HEADERS },
  );
}
