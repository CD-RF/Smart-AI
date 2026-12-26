/**
 * 联网检索的额度与频次控制。
 *
 * 解决两个真实问题：
 * 1. 单次办理里模型可能反复核验，把第三方检索额度打空；
 * 2. 额度耗尽后仍反复请求，用户等 6 秒却只拿到“未核验”。
 *
 * 维度：单任务（10 分钟窗口）+ 全局（1 分钟窗口）+ 供应商冷却（额度用完）。
 * 计数落 SQLite：重启不清零，多进程也一致；真正多副本仍需换成 Redis。
 */

import { getDb } from "@/lib/store";

export type QuotaReason = "task" | "global" | "cooldown";

export type QuotaDecision = {
  allowed: boolean;
  reason?: QuotaReason;
  retryAfterMs?: number;
};

function envNumber(key: string, fallback: number): number {
  const value = Number(process.env[key]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export const SEARCH_LIMITS = {
  perTaskHits: envNumber("WEB_SEARCH_MAX_PER_TASK", 6),
  taskWindowMs: 10 * 60 * 1000,
  globalHits: envNumber("WEB_SEARCH_MAX_PER_MINUTE", 20),
  globalWindowMs: 60 * 1000,
  cooldownMs: envNumber("WEB_SEARCH_COOLDOWN_MS", 10 * 60 * 1000),
};

/** 用户可见文案：两处都带“请等待一下重试”，避免出现“系统错误”这类无法行动的提示。 */
export const SEARCH_LIMIT_NOTE = "最近查询比较频繁，请稍等一会儿再试。";
export const SEARCH_QUOTA_NOTE = "最近查询比较频繁，请稍等一会儿再试；本次先依据政策库整理。";

/**
 * 计数落 SQLite 而不是内存：生产构建下内存状态跨请求不可靠（已实测），
 * 重启即清零也会让额度形同虚设。单实例 SQLite 写入是微秒级，代价可忽略。
 */
function readCounter(key: string, windowMs: number): { hits: number; start: number } {
  const now = Date.now();
  const row = getDb().prepare("SELECT hits, window_start FROM quota_counters WHERE key = ?").get(key) as
    | { hits?: unknown; window_start?: unknown }
    | undefined;
  if (!row) return { hits: 0, start: now };
  const start = Number(row.window_start) || 0;
  if (!start || now - start >= windowMs) return { hits: 0, start: now };
  return { hits: Number(row.hits) || 0, start };
}

function writeCounter(key: string, hits: number, start: number) {
  getDb().prepare(`
    INSERT INTO quota_counters (key, hits, window_start) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET hits = excluded.hits, window_start = excluded.window_start
  `).run(key, hits, start);
}

/** 只读检查，不消耗额度：调用方可以先判断要不要发起请求。 */
export function checkSearchQuota(taskId?: string): QuotaDecision {
  const cooldown = readCounter("cooldown", Number.MAX_SAFE_INTEGER);
  // 空记录的起点取自读取时刻，不能与读取前的时间比较，否则跨毫秒时会误报冷却。
  const now = Date.now();
  if (cooldown.start > now) {
    return { allowed: false, reason: "cooldown", retryAfterMs: cooldown.start - now };
  }

  const global = readCounter("global", SEARCH_LIMITS.globalWindowMs);
  if (global.hits >= SEARCH_LIMITS.globalHits) {
    return { allowed: false, reason: "global", retryAfterMs: SEARCH_LIMITS.globalWindowMs - (now - global.start) };
  }

  if (taskId) {
    const task = readCounter(`task:${taskId}`, SEARCH_LIMITS.taskWindowMs);
    if (task.hits >= SEARCH_LIMITS.perTaskHits) {
      return { allowed: false, reason: "task", retryAfterMs: SEARCH_LIMITS.taskWindowMs - (now - task.start) };
    }
  }

  return { allowed: true };
}

/** 真正发出请求前调用：失败也算一次，避免“查询一直失败所以无限重试”。 */
export function consumeSearchQuota(taskId?: string) {
  const global = readCounter("global", SEARCH_LIMITS.globalWindowMs);
  writeCounter("global", global.hits + 1, global.start);
  if (taskId) {
    const task = readCounter(`task:${taskId}`, SEARCH_LIMITS.taskWindowMs);
    writeCounter(`task:${taskId}`, task.hits + 1, task.start);
  }
}

/** 供应商返回额度不足（403）时进入冷却，期间直接走降级通道，不再空转。 */
export function markSearchProviderExhausted(ms = SEARCH_LIMITS.cooldownMs) {
  writeCounter("cooldown", 0, Date.now() + ms);
}

export function searchCooldownRemaining(): number {
  const until = readCounter("cooldown", Number.MAX_SAFE_INTEGER).start;
  return Math.max(0, until - Date.now());
}

export function quotaNoteFor(reason: QuotaReason | undefined): string {
  return reason === "cooldown" ? SEARCH_QUOTA_NOTE : SEARCH_LIMIT_NOTE;
}

/** 仅供测试与运维排障使用。 */
export function resetSearchQuota() {
  getDb().prepare("DELETE FROM quota_counters").run();
}

