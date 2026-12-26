import { randomBytes, timingSafeEqual } from "node:crypto";
import QRCode from "qrcode";
import { authConfig, wechatCredentials } from "./config";
import { authPool, withTransaction, type PoolConnection, type ResultSetHeader, type RowDataPacket } from "./db";
import { AuthError } from "./errors";
import { consumeLimits } from "./rate-limit";
import { hashAuthToken, rowToPublicUser, type PublicUser, type UserRow } from "./session";
import { issueSessionForUser, recordAuthEvent, USER_COLUMNS, type RequestMeta } from "./service";
import {
  buildWechatAuthorizeUrl,
  exchangeWechatCode,
  resolveWechatRedirectUri,
  type WechatProfile,
} from "./wechat";

const STATE_PATTERN = /^[a-f0-9]{32}$/;
const TICKET_PATTERN = /^[a-f0-9]{48}$/;
/** 扫码确认后允许轮询端取走登录态的时间，避免临界过期时前功尽弃。 */
const CONFIRM_GRACE_MS = 60 * 1000;

export type WechatQrResponse =
  | { configured: false }
  | {
      configured: true;
      state: string;
      ticket: string;
      qrDataUrl: string;
      expiresAt: string;
      ttlSeconds: number;
    };

/**
 * 生成一次扫码登录：state 拼进微信授权地址，ticket 只返回给发起扫码的浏览器用于轮询，
 * 库里只存 ticket 的摘要，拿到 state 的人无法冒充轮询端取走登录态。
 */
export async function createWechatQr(request: Request, meta: RequestMeta): Promise<WechatQrResponse> {
  if (!wechatCredentials()) return { configured: false };
  const redirectUri = resolveWechatRedirectUri(request);
  if (!redirectUri) throw new AuthError(503, "wechat_unavailable", "微信登录暂未完成配置，请使用其他方式登录。");

  const limit = await consumeLimits([{ key: `wechat:qr:ip:${meta.ip}`, windowMs: 10 * 60 * 1000, max: 30 }]);
  if (!limit.allowed) {
    throw new AuthError(429, "too_many_requests", "操作过于频繁，请稍后再试。", { retryAfter: limit.retryAfterSeconds });
  }

  const ttlSeconds = authConfig().wechatStateTtlSeconds;
  const state = randomBytes(16).toString("hex");
  const ticket = randomBytes(24).toString("hex");
  const authorizeUrl = buildWechatAuthorizeUrl(state, redirectUri);
  if (!authorizeUrl) return { configured: false };

  const qrSvg = await QRCode.toString(authorizeUrl, {
    type: "svg",
    margin: 1,
    width: 420,
    errorCorrectionLevel: "M",
  });
  const qrDataUrl = `data:image/svg+xml;base64,${Buffer.from(qrSvg, "utf8").toString("base64")}`;

  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
  const pool = await authPool();
  await pool.query(
    `INSERT INTO auth_wechat_states (state, ticket_hash, status, ip, expires_at, created_at, updated_at)
     VALUES (?, ?, 'pending', ?, ?, ?, ?)`,
    [state, hashAuthToken(ticket), meta.ip.slice(0, 64), expiresAt, now, now],
  );

  return { configured: true, state, ticket, qrDataUrl, expiresAt: expiresAt.toISOString(), ttlSeconds };
}

export type WechatPollResult =
  | { status: "pending"; expiresAt: string }
  | { status: "confirmed"; user: PublicUser; token: string; maxAgeSeconds: number }
  | { status: "expired" }
  | { status: "used" }
  | { status: "invalid" };

/** 登录页轮询：pending 继续等待；confirmed 时由本次响应签发会话并种下 Cookie。 */
export async function pollWechatLogin(
  stateInput: string | null,
  ticketInput: string | null,
  meta: RequestMeta,
): Promise<WechatPollResult> {
  if (!stateInput || !ticketInput || !STATE_PATTERN.test(stateInput) || !TICKET_PATTERN.test(ticketInput)) {
    return { status: "invalid" };
  }
  const ticketHash = hashAuthToken(ticketInput);

  type Outcome =
    | { kind: "pending"; expiresAt: string }
    | { kind: "expired" }
    | { kind: "used" }
    | { kind: "invalid" }
    | { kind: "confirmed"; userId: number };

  const outcome = await withTransaction<Outcome>(async (conn) => {
    const now = new Date();
    const [rows] = await conn.query<RowDataPacket[]>(
      "SELECT state, ticket_hash, status, user_id, expires_at FROM auth_wechat_states WHERE state = ? LIMIT 1 FOR UPDATE",
      [stateInput],
    );
    const row = rows[0];
    if (!row) return { kind: "invalid" };
    const expected = Buffer.from(String(row.ticket_hash), "utf8");
    const actual = Buffer.from(ticketHash, "utf8");
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return { kind: "invalid" };

    const status = String(row.status);
    const expiresAt = new Date(row.expires_at);
    if (status === "pending") {
      if (expiresAt.getTime() <= now.getTime()) {
        await conn.query("UPDATE auth_wechat_states SET status = 'expired', updated_at = ? WHERE state = ?", [
          now,
          stateInput,
        ]);
        return { kind: "expired" };
      }
      return { kind: "pending", expiresAt: expiresAt.toISOString() };
    }
    if (status === "confirmed") {
      if (!row.user_id) return { kind: "invalid" };
      if (expiresAt.getTime() + CONFIRM_GRACE_MS <= now.getTime()) {
        await conn.query("UPDATE auth_wechat_states SET status = 'expired', updated_at = ? WHERE state = ?", [
          now,
          stateInput,
        ]);
        return { kind: "expired" };
      }
      // 一次性消费：同一二维码只允许换一次会话。
      await conn.query(
        "UPDATE auth_wechat_states SET status = 'consumed', consumed_at = ?, updated_at = ? WHERE state = ?",
        [now, now, stateInput],
      );
      return { kind: "confirmed", userId: Number(row.user_id) };
    }
    if (status === "consumed") return { kind: "used" };
    return { kind: "expired" };
  });

  if (outcome.kind === "pending") return { status: "pending", expiresAt: outcome.expiresAt };
  if (outcome.kind === "used") return { status: "used" };
  if (outcome.kind === "confirmed") {
    try {
      const session = await issueSessionForUser(outcome.userId, { remember: true, meta });
      await recordAuthEvent("login", outcome.userId, meta, "wechat");
      return { status: "confirmed", user: session.user, token: session.token, maxAgeSeconds: session.maxAgeSeconds };
    } catch (error) {
      if (error instanceof AuthError) return { status: "expired" };
      throw error;
    }
  }
  return { status: outcome.kind };
}

async function findOrCreateWechatUser(
  conn: PoolConnection,
  profile: WechatProfile,
  now: Date,
): Promise<{ row: UserRow; created: boolean }> {
  const [byOpenid] = await conn.query<RowDataPacket[]>(
    `SELECT ${USER_COLUMNS} FROM auth_users WHERE wechat_openid = ? LIMIT 1 FOR UPDATE`,
    [profile.openid],
  );
  let row = byOpenid[0] as UserRow | undefined;

  if (!row && profile.unionid) {
    const [byUnion] = await conn.query<RowDataPacket[]>(
      `SELECT ${USER_COLUMNS} FROM auth_users WHERE wechat_unionid = ? LIMIT 1 FOR UPDATE`,
      [profile.unionid],
    );
    row = byUnion[0] as UserRow | undefined;
    if (row) {
      // 同一开放平台账号下新增了网站应用：补上当前应用的 openid。
      await conn.query("UPDATE auth_users SET wechat_openid = ?, updated_at = ? WHERE id = ?", [
        profile.openid,
        now,
        row.id,
      ]);
    }
  }

  let created = false;
  if (!row) {
    try {
      const [result] = await conn.query<ResultSetHeader>(
        `INSERT INTO auth_users (wechat_openid, wechat_unionid, nickname, avatar_url, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [profile.openid, profile.unionid, profile.nickname, profile.avatarUrl, now, now],
      );
      const [createdRows] = await conn.query<RowDataPacket[]>(`SELECT ${USER_COLUMNS} FROM auth_users WHERE id = ?`, [
        result.insertId,
      ]);
      row = createdRows[0] as UserRow;
      created = true;
    } catch (error) {
      if ((error as { code?: string }).code !== "ER_DUP_ENTRY") throw error;
      const [retryRows] = await conn.query<RowDataPacket[]>(
        `SELECT ${USER_COLUMNS} FROM auth_users WHERE wechat_openid = ? LIMIT 1 FOR UPDATE`,
        [profile.openid],
      );
      row = retryRows[0] as UserRow | undefined;
    }
  }

  if (!row) throw new AuthError(500, "wechat_user_failed", "创建账号失败，请稍后重试。");
  if (Number(row.status ?? 1) !== 1) throw new AuthError(403, "account_disabled", "账号已被停用，请联系管理员。");
  return { row, created };
}

/** 微信回调：用授权 code 找到或创建用户，并把二维码状态推进到 confirmed，等待轮询端取走会话。 */
export async function completeWechatLogin(
  input: { code: string | null; state: string | null },
  meta: RequestMeta,
): Promise<{ user: PublicUser; isNewUser: boolean }> {
  if (!input.state || !STATE_PATTERN.test(input.state)) {
    throw new AuthError(400, "wechat_state_invalid", "二维码已失效，请在登录页刷新后重新扫码。");
  }
  const pool = await authPool();
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT status, expires_at FROM auth_wechat_states WHERE state = ? LIMIT 1",
    [input.state],
  );
  const stateRow = rows[0];
  if (!stateRow) {
    throw new AuthError(400, "wechat_state_invalid", "二维码已失效，请在登录页刷新后重新扫码。");
  }
  if (String(stateRow.status) !== "pending") {
    throw new AuthError(
      409,
      "wechat_state_used",
      String(stateRow.status) === "expired"
        ? "二维码已过期，请在登录页刷新后重新扫码。"
        : "该二维码已使用，请在登录页刷新后重试。",
    );
  }
  if (new Date(stateRow.expires_at).getTime() <= Date.now()) {
    throw new AuthError(410, "wechat_state_expired", "二维码已过期，请在登录页刷新后重新扫码。");
  }
  if (!input.code) {
    throw new AuthError(400, "wechat_denied", "您已取消微信授权，请在登录页重新扫码。");
  }

  const profile = await exchangeWechatCode(input.code);

  type Outcome = { ok: true; user: PublicUser; isNewUser: boolean } | { ok: false; error: AuthError };
  const outcome = await withTransaction<Outcome>(async (conn) => {
    const now = new Date();
    const [locked] = await conn.query<RowDataPacket[]>(
      "SELECT status, expires_at FROM auth_wechat_states WHERE state = ? LIMIT 1 FOR UPDATE",
      [input.state],
    );
    const current = locked[0];
    if (
      !current ||
      String(current.status) !== "pending" ||
      new Date(current.expires_at).getTime() <= now.getTime()
    ) {
      return {
        ok: false,
        error: new AuthError(409, "wechat_state_used", "该二维码已使用或已过期，请在登录页刷新后重试。"),
      };
    }
    const { row, created } = await findOrCreateWechatUser(conn, profile, now);
    await conn.query(
      "UPDATE auth_wechat_states SET status = 'confirmed', user_id = ?, updated_at = ? WHERE state = ?",
      [row.id, now, input.state],
    );
    return { ok: true, user: rowToPublicUser(row), isNewUser: created };
  });

  if (!outcome.ok) throw outcome.error;
  await recordAuthEvent(outcome.isNewUser ? "register" : "wechat_scan", outcome.user.id, meta, "wechat");
  return { user: outcome.user, isNewUser: outcome.isNewUser };
}
