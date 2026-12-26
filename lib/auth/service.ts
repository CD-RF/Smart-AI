import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { authPool, withTransaction, type ResultSetHeader, type RowDataPacket } from "./db";
import { authSecret, authConfig } from "./config";
import { AuthError } from "./errors";
import { consumeDummyPasswordCheck, hashPassword, verifyPassword } from "./password";
import { consumeLimits, cleanupAuthGarbage, incrementCounter, peekCounter, resetCounter } from "./rate-limit";
import {
  createAuthSession,
  rowToPublicUser,
  type PublicUser,
} from "./session";
import { sendVerificationSms, SmsSendError } from "./sms";
import { detectPhoneExistence } from "./phone-detect";
import {
  accountError,
  defaultNickname,
  maskPhone,
  newPasswordError,
  normalizePhone,
  phoneError,
  smsCodeError,
  usernameError,
} from "./validation";
import type { UserRow } from "./session";

export type RequestMeta = { ip: string; userAgent: string };
export type SmsPurpose = "login" | "register";

export type AuthSessionResult = {
  user: PublicUser;
  token: string;
  maxAgeSeconds: number;
  isNewUser: boolean;
};

export type SmsSendResult = {
  cooldownSeconds: number;
  expiresInSeconds: number;
  /** 仅本地开发（console 通道、非生产环境）返回，便于联调；生产环境永远为 undefined。 */
  devCode?: string;
};

export const USER_COLUMNS = "id, phone, password_hash, nickname, avatar_url, status, created_at";

function hashSmsCode(phone: string, purpose: SmsPurpose, code: string): string {
  return createHmac("sha256", authSecret()).update(`${phone}:${purpose}:${code}`).digest("hex");
}

export async function recordAuthEvent(
  event: string,
  userId: number | null,
  meta: Pick<RequestMeta, "ip">,
  detail = "",
): Promise<void> {
  try {
    const pool = await authPool();
    await pool.query(
      "INSERT INTO auth_events (user_id, event, ip, detail, created_at) VALUES (?, ?, ?, ?, ?)",
      [userId, event, meta.ip.slice(0, 64), detail.slice(0, 255), new Date()],
    );
  } catch (error) {
    console.warn("[auth] 写入认证事件失败", event, error instanceof Error ? error.message : error);
  }
}

export async function requireUserById(userId: number): Promise<UserRow> {
  const pool = await authPool();
  const [rows] = await pool.query<RowDataPacket[]>(`SELECT ${USER_COLUMNS} FROM auth_users WHERE id = ? LIMIT 1`, [userId]);
  const row = rows[0] as UserRow | undefined;
  if (!row) throw new AuthError(401, "user_not_found", "账号不存在或已被移除，请重新登录。");
  return row;
}

/** 为已有账号签发会话；被停用的账号在此统一拦截。 */
export async function issueSessionForUser(
  userId: number,
  options: { remember: boolean; meta: RequestMeta },
): Promise<AuthSessionResult> {
  const row = await requireUserById(userId);
  if (Number(row.status ?? 1) !== 1) {
    throw new AuthError(403, "account_disabled", "账号已被停用，请联系管理员。");
  }
  const session = await createAuthSession(userId, {
    remember: options.remember,
    ip: options.meta.ip,
    userAgent: options.meta.userAgent,
  });
  return { user: rowToPublicUser(row), ...session, isNewUser: false };
}

/* ------------------------------------------------------------------ */
/* 短信验证码：发送、限流、校验                                          */
/* ------------------------------------------------------------------ */

export async function requestSmsCode(
  input: { phone?: unknown; purpose?: unknown },
  meta: RequestMeta,
): Promise<SmsSendResult> {
  const cfg = authConfig();
  const phone = normalizePhone(input.phone);
  const phoneMsg = phoneError(phone);
  if (phoneMsg) throw new AuthError(400, "invalid_phone", phoneMsg, { field: "phone" });
  if (input.purpose !== "login" && input.purpose !== "register") {
    throw new AuthError(400, "invalid_purpose", "不支持的验证码用途。");
  }
  const purpose: SmsPurpose = input.purpose;
  if (!cfg.sms.provider) {
    throw new AuthError(503, "sms_unavailable", "短信服务暂未开通，请使用密码登录。");
  }

  const pool = await authPool();
  if (purpose === "register") {
    const [exists] = await pool.query<RowDataPacket[]>("SELECT id FROM auth_users WHERE phone = ? LIMIT 1", [phone]);
    if (exists.length) {
      throw new AuthError(409, "phone_registered", "该手机号已注册，请直接登录。", { field: "phone" });
    }
  }

  const { intervalSeconds, ttlSeconds, maxPerHour, maxPerDay, ipMaxPerHour, ipMaxPerDay } = cfg.sms;
  const outcome = await consumeLimits([
    { key: `sms:cooldown:${phone}`, windowMs: intervalSeconds * 1000, max: 1 },
    { key: `sms:phone:hour:${phone}`, windowMs: 60 * 60 * 1000, max: maxPerHour },
    { key: `sms:phone:day:${phone}`, windowMs: 24 * 60 * 60 * 1000, max: maxPerDay },
    { key: `sms:ip:hour:${meta.ip}`, windowMs: 60 * 60 * 1000, max: ipMaxPerHour },
    { key: `sms:ip:day:${meta.ip}`, windowMs: 24 * 60 * 60 * 1000, max: ipMaxPerDay },
  ]);

  if (!outcome.allowed) {
    const { key, retryAfterSeconds } = outcome;
    const cooldown = key.startsWith("sms:cooldown:");
    const message = cooldown
      ? `验证码发送过于频繁，请 ${retryAfterSeconds} 秒后再试。`
      : key.startsWith("sms:phone:")
        ? "该手机号获取验证码的次数较多，请稍后再试。"
        : "当前网络请求验证码过于频繁，请稍后再试。";
    throw new AuthError(429, cooldown ? "sms_cooldown" : "sms_rate_limited", message, {
      field: "code",
      retryAfter: retryAfterSeconds,
    });
  }

  const existence = await detectPhoneExistence(phone);
  if (existence === "empty") {
    throw new AuthError(400, "phone_not_exist", "该手机号为空号或未在网，请核对后重试。", { field: "phone" });
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);

  // 同一手机号同一用途只保留最新一条有效验证码。
  await pool.query(
    "UPDATE auth_sms_codes SET consumed_at = ? WHERE phone = ? AND purpose = ? AND consumed_at IS NULL",
    [now, phone, purpose],
  );
  const [inserted] = await pool.query<ResultSetHeader>(
    `INSERT INTO auth_sms_codes (phone, purpose, code_hash, attempts, max_attempts, ip, expires_at, created_at)
     VALUES (?, ?, ?, 0, ?, ?, ?, ?)`,
    [phone, purpose, hashSmsCode(phone, purpose, code), cfg.sms.maxVerifyAttempts, meta.ip.slice(0, 64), expiresAt, now],
  );

  try {
    await sendVerificationSms(phone, code);
  } catch (error) {
    // 通道失败不算一次“已发送”：作废验证码并退回冷却，用户可立即重试。
    await pool
      .query("UPDATE auth_sms_codes SET consumed_at = ? WHERE id = ?", [new Date(), inserted.insertId])
      .catch(() => undefined);
    await resetCounter(`sms:cooldown:${phone}`).catch(() => undefined);
    const detail = error instanceof SmsSendError ? `${error.provider}: ${error.detail}` : String(error);
    console.error(`[auth] 短信发送失败 phone=${maskPhone(phone)} detail=${detail}`);
    throw new AuthError(502, "sms_send_failed", "验证码发送失败，请稍后重试。");
  }

  await recordAuthEvent("sms_send", null, meta, purpose);
  void cleanupAuthGarbage();

  const devCode = cfg.sms.provider === "console" && process.env.NODE_ENV !== "production" ? code : undefined;
  return { cooldownSeconds: intervalSeconds, expiresInSeconds: ttlSeconds, ...(devCode ? { devCode } : {}) };
}

export type PhoneCheckResult = {
  phoneMasked: string;
  /** 数据库中是否已经存在该手机号账号。 */
  registered: boolean;
  /** carrier_active：已通过运营商号码检测确认在网；sms_verification_required：待短信验证码确认可达。 */
  existence: "carrier_active" | "sms_verification_required";
};

/**
 * 注册前手机号核验：格式/号段校验、数据库查重、可选运营商号码检测。
 * 按 IP 限流，避免被用于批量探测手机号是否已注册。
 */
export async function checkPhoneAvailability(
  input: { phone?: unknown; purpose?: unknown },
  meta: RequestMeta,
): Promise<PhoneCheckResult> {
  const phone = normalizePhone(input.phone);
  const phoneMsg = phoneError(phone);
  if (phoneMsg) throw new AuthError(400, "invalid_phone", phoneMsg, { field: "phone" });
  if (input.purpose !== "login" && input.purpose !== "register") {
    throw new AuthError(400, "invalid_purpose", "不支持的手机号核验用途。");
  }

  const outcome = await consumeLimits([
    { key: `phone-check:ip:minute:${meta.ip}`, windowMs: 60 * 1000, max: 30 },
    { key: `phone-check:ip:hour:${meta.ip}`, windowMs: 60 * 60 * 1000, max: 300 },
  ]);
  if (!outcome.allowed) {
    throw new AuthError(429, "phone_check_rate_limited", `手机号核验过于频繁，请 ${outcome.retryAfterSeconds} 秒后再试。`, {
      retryAfter: outcome.retryAfterSeconds,
    });
  }

  const existence = await detectPhoneExistence(phone);
  if (existence === "empty") {
    throw new AuthError(400, "phone_not_exist", "该手机号为空号或未在网，请核对后重试。", { field: "phone" });
  }

  const pool = await authPool();
  const [rows] = await pool.query<RowDataPacket[]>("SELECT id FROM auth_users WHERE phone = ? LIMIT 1", [phone]);
  return {
    phoneMasked: maskPhone(phone),
    registered: rows.length > 0,
    existence: existence === "active" ? "carrier_active" : "sms_verification_required",
  };
}

export async function checkUsernameAvailability(
  input: { username?: unknown },
  meta: RequestMeta,
): Promise<{ username: string; available: boolean }> {
  const username = String(input.username ?? "").trim();
  const error = usernameError(username);
  if (error) throw new AuthError(400, "invalid_username", error, { field: "username" });

  const outcome = await consumeLimits([
    { key: `username-check:ip:minute:${meta.ip}`, windowMs: 60 * 1000, max: 30 },
    { key: `username-check:ip:hour:${meta.ip}`, windowMs: 60 * 60 * 1000, max: 300 },
  ]);
  if (!outcome.allowed) {
    throw new AuthError(429, "username_check_rate_limited", `用户名核验过于频繁，请 ${outcome.retryAfterSeconds} 秒后再试。`, {
      retryAfter: outcome.retryAfterSeconds,
    });
  }

  const pool = await authPool();
  const [rows] = await pool.query<RowDataPacket[]>("SELECT id FROM auth_users WHERE username = ? LIMIT 1", [username]);
  return { username, available: rows.length === 0 };
}

type VerifyOutcome = { ok: true } | { ok: false; error: AuthError };

async function verifySmsCode(phone: string, purpose: SmsPurpose, code: string, meta: RequestMeta): Promise<void> {
  const outcome = await withTransaction<VerifyOutcome>(async (conn) => {
    const now = new Date();
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT id, code_hash, attempts, max_attempts, expires_at
       FROM auth_sms_codes
       WHERE phone = ? AND purpose = ? AND consumed_at IS NULL
       ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [phone, purpose],
    );
    const row = rows[0];
    if (!row) {
      return {
        ok: false,
        error: new AuthError(400, "code_invalid", "验证码已失效，请重新获取。", { field: "code" }),
      };
    }
    const id = Number(row.id);
    if (new Date(row.expires_at).getTime() <= now.getTime()) {
      await conn.query("UPDATE auth_sms_codes SET consumed_at = ? WHERE id = ?", [now, id]);
      return {
        ok: false,
        error: new AuthError(400, "code_expired", "验证码已过期，请重新获取。", { field: "code" }),
      };
    }

    const attempts = Number(row.attempts);
    const maxAttempts = Number(row.max_attempts);
    if (attempts >= maxAttempts) {
      return {
        ok: false,
        error: new AuthError(400, "code_attempts_exceeded", "验证码错误次数过多，请重新获取。", { field: "code" }),
      };
    }

    const expected = Buffer.from(String(row.code_hash), "hex");
    const actual = Buffer.from(hashSmsCode(phone, purpose, code), "hex");
    const matched = expected.length === actual.length && timingSafeEqual(expected, actual);
    if (!matched) {
      const nextAttempts = attempts + 1;
      const exhausted = nextAttempts >= maxAttempts;
      if (exhausted) {
        await conn.query("UPDATE auth_sms_codes SET attempts = ?, consumed_at = ? WHERE id = ?", [nextAttempts, now, id]);
      } else {
        await conn.query("UPDATE auth_sms_codes SET attempts = ? WHERE id = ?", [nextAttempts, id]);
      }
      return {
        ok: false,
        error: new AuthError(
          400,
          exhausted ? "code_attempts_exceeded" : "code_incorrect",
          exhausted ? "验证码错误次数过多，请重新获取。" : `验证码不正确，还可尝试 ${maxAttempts - nextAttempts} 次。`,
          { field: "code" },
        ),
      };
    }

    await conn.query("UPDATE auth_sms_codes SET consumed_at = ? WHERE id = ?", [now, id]);
    return { ok: true };
  });

  if (!outcome.ok) {
    await recordAuthEvent("sms_verify_failed", null, meta, outcome.error.code);
    throw outcome.error;
  }
}

/* ------------------------------------------------------------------ */
/* 注册 / 验证码登录 / 密码登录                                         */
/* ------------------------------------------------------------------ */

export async function registerAccount(
  input: {
    phone?: unknown;
    username?: unknown;
    code?: unknown;
    password?: unknown;
    confirmPassword?: unknown;
    agree?: unknown;
  },
  meta: RequestMeta,
): Promise<{ user: PublicUser }> {
  const phone = normalizePhone(input.phone);
  const phoneMsg = phoneError(phone);
  if (phoneMsg) throw new AuthError(400, "invalid_phone", phoneMsg, { field: "phone" });

  const username = String(input.username ?? "").trim();
  const usernameMsg = usernameError(username);
  if (usernameMsg) throw new AuthError(400, "invalid_username", usernameMsg, { field: "username" });

  const code = String(input.code ?? "").trim();
  const codeMsg = smsCodeError(code);
  if (codeMsg) throw new AuthError(400, "invalid_code", codeMsg, { field: "code" });

  const password = String(input.password ?? "");
  const passwordMsg = newPasswordError(password);
  if (passwordMsg) throw new AuthError(400, "invalid_password", passwordMsg, { field: "password" });
  if (input.confirmPassword !== undefined && String(input.confirmPassword) !== password) {
    throw new AuthError(400, "password_mismatch", "两次输入的密码不一致。", { field: "confirmPassword" });
  }

  if (input.agree !== true) {
    throw new AuthError(400, "agreement_required", "请先阅读并同意《用户服务协议》和《隐私政策》。", {
      field: "agree",
    });
  }

  const pool = await authPool();
  const [sameUsername] = await pool.query<RowDataPacket[]>(
    "SELECT id FROM auth_users WHERE username = ? LIMIT 1",
    [username],
  );
  if (sameUsername.length) {
    throw new AuthError(409, "username_taken", "该用户名已被使用，请换一个。", { field: "username" });
  }

  await verifySmsCode(phone, "register", code, meta);

  const passwordHash = await hashPassword(password);
  const now = new Date();
  let userId: number;
  try {
    // 用户名即登录账号，同时作为默认展示昵称保存。
    const [result] = await pool.query<ResultSetHeader>(
      "INSERT INTO auth_users (username, phone, password_hash, nickname, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      [username, phone, passwordHash, username, now, now],
    );
    userId = Number(result.insertId);
  } catch (error) {
    if ((error as { code?: string }).code === "ER_DUP_ENTRY") {
      const detail = String((error as { sqlMessage?: string }).sqlMessage ?? (error as { message?: string }).message ?? "");
      if (detail.includes("username")) {
        throw new AuthError(409, "username_taken", "该用户名已被使用，请换一个。", { field: "username" });
      }
      throw new AuthError(409, "phone_registered", "该手机号已注册，请直接登录。", { field: "phone" });
    }
    throw error;
  }

  const user = rowToPublicUser(await requireUserById(userId));
  await recordAuthEvent("register", userId, meta, "phone");
  void cleanupAuthGarbage();
  // 注册成功不自动登录，由前端切换至密码登录并自动填入用户名。
  return { user };
}

export async function loginWithCode(
  input: { phone?: unknown; code?: unknown; remember?: unknown },
  meta: RequestMeta,
): Promise<AuthSessionResult> {
  const phone = normalizePhone(input.phone);
  const phoneMsg = phoneError(phone);
  if (phoneMsg) throw new AuthError(400, "invalid_phone", phoneMsg, { field: "phone" });

  const code = String(input.code ?? "").trim();
  const codeMsg = smsCodeError(code);
  if (codeMsg) throw new AuthError(400, "invalid_code", codeMsg, { field: "code" });

  await verifySmsCode(phone, "login", code, meta);

  const pool = await authPool();
  const [rows] = await pool.query<RowDataPacket[]>(`SELECT ${USER_COLUMNS} FROM auth_users WHERE phone = ? LIMIT 1`, [
    phone,
  ]);
  let userId: number;
  let isNewUser = false;

  if (rows.length) {
    userId = Number(rows[0].id);
  } else {
    // 未注册手机号验证通过后自动创建账号，与主流平台的验证码登录一致。
    const now = new Date();
    try {
      const [result] = await pool.query<ResultSetHeader>(
        "INSERT INTO auth_users (phone, nickname, created_at, updated_at) VALUES (?, ?, ?, ?)",
        [phone, defaultNickname(phone), now, now],
      );
      userId = Number(result.insertId);
      isNewUser = true;
    } catch (error) {
      if ((error as { code?: string }).code !== "ER_DUP_ENTRY") throw error;
      const [retryRows] = await pool.query<RowDataPacket[]>(
        `SELECT ${USER_COLUMNS} FROM auth_users WHERE phone = ? LIMIT 1`,
        [phone],
      );
      if (!retryRows.length) throw error;
      userId = Number(retryRows[0].id);
    }
  }

  const result = await issueSessionForUser(userId, { remember: input.remember === true, meta });
  await recordAuthEvent("login", userId, meta, "sms_code");
  void cleanupAuthGarbage();
  return { ...result, isNewUser };
}

export async function loginWithPassword(
  input: { account?: unknown; phone?: unknown; password?: unknown; remember?: unknown },
  meta: RequestMeta,
): Promise<AuthSessionResult> {
  const cfg = authConfig();
  const account = String(input.account ?? input.phone ?? "").trim();
  const accountMsg = accountError(account);
  if (accountMsg) throw new AuthError(400, "invalid_account", accountMsg, { field: "account" });

  const password = String(input.password ?? "");
  if (!password) throw new AuthError(400, "invalid_password", "请输入密码", { field: "password" });

  const ipWindowMs = 15 * 60 * 1000;
  const ipKey = `login:fail:ip:${meta.ip}`;
  const ipPeek = await peekCounter(ipKey, ipWindowMs);
  if (ipPeek.hits >= cfg.passwordIpMaxAttempts) {
    const retryAfter = Math.max(1, Math.ceil((ipPeek.resetAt.getTime() - Date.now()) / 1000));
    throw new AuthError(429, "too_many_attempts", "尝试次数过多，请稍后再试。", { retryAfter });
  }

  const lockMs = cfg.passwordLockMinutes * 60 * 1000;
  const pool = await authPool();
  // 新账号以用户名登录；兼容历史账号直接用注册手机号作为账号登录。
  const [byUsername] = await pool.query<RowDataPacket[]>(
    `SELECT ${USER_COLUMNS} FROM auth_users WHERE username = ? LIMIT 1`,
    [account],
  );
  let row = byUsername[0] as UserRow | undefined;
  if (!row && phoneError(account) === null) {
    const [byPhone] = await pool.query<RowDataPacket[]>(
      `SELECT ${USER_COLUMNS} FROM auth_users WHERE phone = ? LIMIT 1`,
      [normalizePhone(account)],
    );
    row = byPhone[0] as UserRow | undefined;
  }

  if (!row) {
    // 账号不存在也执行一次同等开销的校验，避免通过耗时差异枚举账号。
    await consumeDummyPasswordCheck(password);
    await incrementCounter(ipKey, ipWindowMs);
    await recordAuthEvent("login_failed", null, meta, "password_unknown_account");
    throw new AuthError(401, "invalid_credentials", "账号或密码不正确。");
  }

  const userId = Number(row.id);
  const userKey = `login:fail:user:${userId}`;
  const locked = await peekCounter(userKey, lockMs);
  if (locked.hits >= cfg.passwordMaxAttempts) {
    const seconds = Math.max(1, Math.ceil((locked.resetAt.getTime() - Date.now()) / 1000));
    const minutes = Math.max(1, Math.ceil(seconds / 60));
    throw new AuthError(429, "password_locked", `密码错误次数过多，请 ${minutes} 分钟后再试，或使用验证码登录。`, {
      retryAfter: seconds,
    });
  }

  if (!row.password_hash) {
    await incrementCounter(ipKey, ipWindowMs);
    throw new AuthError(400, "password_not_set", "该账号尚未设置密码，请使用验证码登录。", { field: "password" });
  }

  const matched = await verifyPassword(password, row.password_hash);
  if (!matched) {
    const after = await incrementCounter(userKey, lockMs);
    await incrementCounter(ipKey, ipWindowMs);
    await recordAuthEvent("login_failed", userId, meta, "password");
    if (after.hits >= cfg.passwordMaxAttempts) {
      const seconds = Math.max(1, Math.ceil((after.resetAt.getTime() - Date.now()) / 1000));
      const minutes = Math.max(1, Math.ceil(seconds / 60));
      throw new AuthError(429, "password_locked", `密码错误次数过多，请 ${minutes} 分钟后再试，或使用验证码登录。`, {
        retryAfter: seconds,
      });
    }
    throw new AuthError(401, "invalid_credentials", "账号或密码不正确。");
  }

  if (Number(row.status ?? 1) !== 1) {
    throw new AuthError(403, "account_disabled", "账号已被停用，请联系管理员。");
  }

  await resetCounter(userKey);
  const session = await createAuthSession(userId, {
    remember: input.remember === true,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  await recordAuthEvent("login", userId, meta, "password");
  void cleanupAuthGarbage();
  return { user: rowToPublicUser(row), ...session, isNewUser: false };
}
