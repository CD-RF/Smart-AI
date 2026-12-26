import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import { authPool, closeAuthPool, type RowDataPacket } from "../../lib/auth/db";
import { AUTH_STATE_FILE, E2E_USER_PHONE, loadLocalEnv } from "./env";

/**
 * 首页等页面要求登录后才能访问，端到端用例统一复用这里预置的测试账号会话。
 * 会话令牌与正常登录一致，只在数据库里保存 SHA-256 摘要；测试结束由全局收尾删除。
 */
export default async function globalSetup(): Promise<void> {
  loadLocalEnv();
  const pool = await authPool();
  try {
    const now = new Date();
    await pool.query(
      `INSERT INTO auth_users (phone, nickname, status, created_at, updated_at)
       VALUES (?, ?, 1, ?, ?)
       ON DUPLICATE KEY UPDATE nickname = VALUES(nickname), status = 1, updated_at = VALUES(updated_at)`,
      [E2E_USER_PHONE, "端到端测试用户", now, now],
    );
    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT id FROM auth_users WHERE phone = ? LIMIT 1",
      [E2E_USER_PHONE],
    );
    const userId = Number(rows[0]?.id);
    if (!Number.isFinite(userId)) throw new Error("端到端测试账号创建失败");

    await pool.query("DELETE FROM auth_sessions WHERE user_id = ?", [userId]);
    const token = randomBytes(32).toString("hex");
    const expires = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    await pool.query(
      `INSERT INTO auth_sessions (user_id, token_hash, remember, ip, user_agent, expires_at, created_at, last_seen_at)
       VALUES (?, ?, 0, ?, ?, ?, ?, ?)`,
      [
        userId,
        createHash("sha256").update(token).digest("hex"),
        "127.0.0.1",
        "playwright",
        expires,
        now,
        now,
      ],
    );

    fs.writeFileSync(
      AUTH_STATE_FILE,
      JSON.stringify({
        cookies: [
          {
            name: "smart_ai_auth",
            value: token,
            domain: "127.0.0.1",
            path: "/",
            expires: Math.floor(expires.getTime() / 1000),
            httpOnly: true,
            secure: false,
            sameSite: "Lax",
          },
        ],
        origins: [],
      }),
      { mode: 0o600 },
    );
  } finally {
    await closeAuthPool();
  }
}
