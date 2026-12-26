import { authPool, withTransaction, type RowDataPacket } from "./db";

export type LimitRule = {
  /** 计数桶，例如 sms:cooldown:13800000000；同类键共享一个固定窗口。 */
  key: string;
  windowMs: number;
  max: number;
};

export type LimitOutcome =
  | { allowed: true }
  | { allowed: false; key: string; retryAfterSeconds: number };

/**
 * 固定窗口计数：一次校验多条规则，任何一条超额则整体回滚（其余规则不消耗额度）。
 * 计数落在 MySQL 而不是内存，重启或多实例部署时依然一致。
 */
export async function consumeLimits(rules: LimitRule[]): Promise<LimitOutcome> {
  if (!rules.length) return { allowed: true };
  const now = new Date();

  return withTransaction(async (conn) => {
    let blocked: LimitOutcome | null = null;

    for (const rule of rules) {
      const windowFloor = new Date(now.getTime() - rule.windowMs);
      // 赋值顺序有意义：先按旧的 window_start 计算 hits，再决定是否重置窗口起点。
      await conn.query(
        `INSERT INTO auth_rate_counters (counter_key, hits, window_start)
         VALUES (?, 1, ?) AS incoming
         ON DUPLICATE KEY UPDATE
           hits = IF(auth_rate_counters.window_start <= ?, 1, auth_rate_counters.hits + 1),
           window_start = IF(auth_rate_counters.window_start <= ?, incoming.window_start, auth_rate_counters.window_start)`,
        [rule.key, now, windowFloor, windowFloor],
      );
      const [rows] = await conn.query<RowDataPacket[]>(
        "SELECT hits, window_start FROM auth_rate_counters WHERE counter_key = ?",
        [rule.key],
      );
      const hits = Number(rows[0]?.hits ?? 0);
      const start = new Date(rows[0]?.window_start).getTime();
      if (hits > rule.max) {
        blocked = {
          allowed: false,
          key: rule.key,
          retryAfterSeconds: Math.max(1, Math.ceil((start + rule.windowMs - now.getTime()) / 1000)),
        };
        // 立即回滚本轮已写入的计数，然后把结果带给调用方（withTransaction 会再次 commit 空事务）。
        await conn.rollback();
        return blocked;
      }
    }
    return { allowed: true };
  });
}

/** 只读查看某个计数桶当前状态，不消耗额度。 */
export async function peekCounter(key: string, windowMs: number): Promise<{ hits: number; resetAt: Date }> {
  const now = Date.now();
  const pool = await authPool();
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT hits, window_start FROM auth_rate_counters WHERE counter_key = ?",
    [key],
  );
  if (!rows.length) return { hits: 0, resetAt: new Date(now + windowMs) };
  const start = new Date(rows[0].window_start).getTime();
  if (now - start >= windowMs) return { hits: 0, resetAt: new Date(now + windowMs) };
  return { hits: Number(rows[0].hits), resetAt: new Date(start + windowMs) };
}

/** 记一次失败（如密码错误），返回本次失败后的计数。 */
export async function incrementCounter(key: string, windowMs: number): Promise<{ hits: number; resetAt: Date }> {
  const now = new Date();
  const windowFloor = new Date(now.getTime() - windowMs);
  return withTransaction(async (conn) => {
    await conn.query(
      `INSERT INTO auth_rate_counters (counter_key, hits, window_start)
       VALUES (?, 1, ?) AS incoming
       ON DUPLICATE KEY UPDATE
         hits = IF(auth_rate_counters.window_start <= ?, 1, auth_rate_counters.hits + 1),
         window_start = IF(auth_rate_counters.window_start <= ?, incoming.window_start, auth_rate_counters.window_start)`,
      [key, now, windowFloor, windowFloor],
    );
    const [rows] = await conn.query<RowDataPacket[]>(
      "SELECT hits, window_start FROM auth_rate_counters WHERE counter_key = ?",
      [key],
    );
    return {
      hits: Number(rows[0].hits),
      resetAt: new Date(new Date(rows[0].window_start).getTime() + windowMs),
    };
  });
}

/** 清除计数桶：登录成功后清空失败次数，或短信发送失败时退回冷却。 */
export async function resetCounter(key: string): Promise<void> {
  const pool = await authPool();
  await pool.query("DELETE FROM auth_rate_counters WHERE counter_key = ?", [key]);
}

/** 清掉过期很久的计数、验证码与扫码记录；由业务流程偶尔触发，无需定时任务。 */
export async function cleanupAuthGarbage(): Promise<void> {
  try {
    const pool = await authPool();
    const now = Date.now();
    const stale = new Date(now - 24 * 60 * 60 * 1000);
    const yesterday = new Date(now - 7 * 24 * 60 * 60 * 1000);
    await Promise.all([
      pool.query("DELETE FROM auth_rate_counters WHERE window_start < ? LIMIT 500", [stale]),
      pool.query("DELETE FROM auth_sms_codes WHERE created_at < ? LIMIT 500", [stale]),
      pool.query("DELETE FROM auth_wechat_states WHERE expires_at < ? LIMIT 500", [yesterday]),
      pool.query("DELETE FROM auth_sessions WHERE expires_at < ? LIMIT 500", [stale]),
    ]);
  } catch (error) {
    console.warn("[auth] 清理过期认证数据失败（不影响当前请求）", error);
  }
}
