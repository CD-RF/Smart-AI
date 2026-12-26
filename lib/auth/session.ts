import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { authPool, type RowDataPacket } from "./db";
import { authConfig } from "./config";
import { maskPhone } from "./validation";

export const AUTH_COOKIE = "smart_ai_auth";
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;

export type PublicUser = {
  id: number;
  nickname: string;
  avatarUrl: string | null;
  phoneMasked: string | null;
  hasPassword: boolean;
  createdAt: string;
};

export function hashAuthToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function readCookie(cookieHeader: string | null | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(`${name}=`)) continue;
    const value = trimmed.slice(name.length + 1);
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return undefined;
}

export function readAuthToken(request: Request): string | undefined {
  const value = readCookie(request.headers.get("cookie"), AUTH_COOKIE);
  return value && TOKEN_PATTERN.test(value) ? value : undefined;
}

export type UserRow = {
  id: number | string;
  phone?: string | null;
  password_hash?: string | null;
  nickname: string;
  avatar_url?: string | null;
  status?: number;
  created_at: Date | string;
};

export function maskStoredPhone(phone: string | null | undefined): string | null {
  return phone ? maskPhone(phone) : null;
}

export function rowToPublicUser(row: UserRow): PublicUser {
  return {
    id: Number(row.id),
    nickname: String(row.nickname ?? "用户"),
    avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
    phoneMasked: maskStoredPhone(row.phone),
    hasPassword: Boolean(row.password_hash),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export async function createAuthSession(
  userId: number,
  options: { remember: boolean; ip: string; userAgent: string },
): Promise<{ token: string; maxAgeSeconds: number }> {
  const cfg = authConfig();
  const days = options.remember ? cfg.rememberTtlDays : cfg.sessionTtlDays;
  const maxAgeSeconds = days * 24 * 60 * 60;
  const token = randomBytes(32).toString("hex");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + maxAgeSeconds * 1000);
  const pool = await authPool();
  await pool.query(
    `INSERT INTO auth_sessions (user_id, token_hash, remember, ip, user_agent, expires_at, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      userId,
      hashAuthToken(token),
      options.remember ? 1 : 0,
      options.ip.slice(0, 64),
      options.userAgent.slice(0, 255),
      expiresAt,
      now,
      now,
    ],
  );
  await pool.query("UPDATE auth_users SET last_login_at = ?, updated_at = ? WHERE id = ?", [now, now, userId]);
  return { token, maxAgeSeconds };
}

export async function resolveAuthSession(
  token: string | undefined,
): Promise<{ user: PublicUser; sessionId: number } | null> {
  if (!token || !TOKEN_PATTERN.test(token)) return null;
  const pool = await authPool();
  const now = new Date();
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT s.id AS session_id, s.last_seen_at, u.id, u.phone, u.password_hash, u.nickname, u.avatar_url, u.created_at
     FROM auth_sessions s
     INNER JOIN auth_users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.status = 1
     LIMIT 1`,
    [hashAuthToken(token), now],
  );
  if (!rows.length) return null;
  const row = rows[0];
  const lastSeen = new Date(row.last_seen_at).getTime();
  if (Number.isFinite(lastSeen) && Date.now() - lastSeen > 5 * 60 * 1000) {
    pool
      .query("UPDATE auth_sessions SET last_seen_at = ? WHERE id = ?", [now, row.session_id])
      .catch(() => undefined);
  }
  return { user: rowToPublicUser(row as unknown as UserRow), sessionId: Number(row.session_id) };
}

export async function revokeAuthSession(token: string | undefined): Promise<void> {
  if (!token || !TOKEN_PATTERN.test(token)) return;
  const pool = await authPool();
  await pool.query("UPDATE auth_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL", [
    new Date(),
    hashAuthToken(token),
  ]);
}

/**
 * 服务端组件读取当前登录用户。数据库不可用时按未登录处理，保证首页等公开页面仍可访问。
 */
export async function getCurrentUser(): Promise<PublicUser | null> {
  try {
    const store = await cookies();
    const session = await resolveAuthSession(store.get(AUTH_COOKIE)?.value);
    return session?.user ?? null;
  } catch (error) {
    console.warn("[auth] 读取登录状态失败", error instanceof Error ? error.message : error);
    return null;
  }
}

export function isSecureRequest(request: Request): boolean {
  const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (forwarded) return forwarded === "https";
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

export function applyAuthCookie(
  response: NextResponse,
  request: Request,
  token: string,
  maxAgeSeconds: number,
): NextResponse {
  response.cookies.set(AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(request),
    path: "/",
    maxAge: maxAgeSeconds,
  });
  return response;
}

export function clearAuthCookie(response: NextResponse, request: Request): NextResponse {
  response.cookies.set(AUTH_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(request),
    path: "/",
    maxAge: 0,
  });
  return response;
}
