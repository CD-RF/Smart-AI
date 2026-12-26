import fs from "node:fs";
import { authPool, closeAuthPool, type RowDataPacket } from "../../lib/auth/db";
import { AUTH_STATE_FILE, E2E_USER_PHONE, loadLocalEnv } from "./env";

/** 清理预置的测试账号、会话与临时登录状态文件，不在数据库和磁盘留下测试痕迹。 */
export default async function globalTeardown(): Promise<void> {
  loadLocalEnv();
  try {
    const pool = await authPool();
    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        "SELECT id FROM auth_users WHERE phone = ? LIMIT 1",
        [E2E_USER_PHONE],
      );
      const userId = rows[0] ? Number(rows[0].id) : null;
      if (userId !== null) {
        await pool.query("DELETE FROM auth_events WHERE user_id = ?", [userId]);
        await pool.query("DELETE FROM auth_sessions WHERE user_id = ?", [userId]);
        await pool.query("DELETE FROM auth_users WHERE id = ?", [userId]);
      }
    } finally {
      await closeAuthPool();
    }
  } catch (error) {
    console.warn("[e2e] 清理端到端测试账号失败", error instanceof Error ? error.message : error);
  } finally {
    fs.rmSync(AUTH_STATE_FILE, { force: true });
  }
}
