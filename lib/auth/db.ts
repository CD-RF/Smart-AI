import mysql, {
  type Pool,
  type PoolConnection,
  type ResultSetHeader,
  type RowDataPacket,
} from "mysql2/promise";
import { mysqlConfig } from "./config";

type AuthGlobals = typeof globalThis & {
  __smartAiAuthPool?: Pool;
};

const authGlobals = globalThis as AuthGlobals;

let bootstrapping: Promise<Pool> | null = null;

/**
 * 认证相关表结构。全部使用 CREATE TABLE IF NOT EXISTS，应用启动后首次访问自动建表；
 * 时间列统一由应用传入 UTC 时间，避免数据库与容器时区不一致。
 */
const SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS auth_users (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    username VARCHAR(64) NULL,
    phone VARCHAR(20) NULL,
    password_hash VARCHAR(255) NULL,
    nickname VARCHAR(64) NOT NULL,
    avatar_url VARCHAR(512) NULL,
    wechat_openid VARCHAR(64) NULL,
    wechat_unionid VARCHAR(64) NULL,
    status TINYINT NOT NULL DEFAULT 1,
    last_login_at DATETIME(3) NULL,
    created_at DATETIME(3) NOT NULL,
    updated_at DATETIME(3) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uk_auth_users_username (username),
    UNIQUE KEY uk_auth_users_phone (phone),
    UNIQUE KEY uk_auth_users_wechat_openid (wechat_openid),
    UNIQUE KEY uk_auth_users_wechat_unionid (wechat_unionid)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS auth_sessions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id BIGINT UNSIGNED NOT NULL,
    token_hash CHAR(64) NOT NULL,
    remember TINYINT(1) NOT NULL DEFAULT 0,
    ip VARCHAR(64) NULL,
    user_agent VARCHAR(255) NULL,
    expires_at DATETIME(3) NOT NULL,
    created_at DATETIME(3) NOT NULL,
    last_seen_at DATETIME(3) NOT NULL,
    revoked_at DATETIME(3) NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uk_auth_sessions_token (token_hash),
    KEY idx_auth_sessions_user (user_id),
    KEY idx_auth_sessions_expires (expires_at),
    CONSTRAINT fk_auth_sessions_user FOREIGN KEY (user_id) REFERENCES auth_users (id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS auth_sms_codes (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    phone VARCHAR(20) NOT NULL,
    purpose VARCHAR(16) NOT NULL,
    code_hash CHAR(64) NOT NULL,
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    max_attempts TINYINT UNSIGNED NOT NULL DEFAULT 5,
    ip VARCHAR(64) NULL,
    expires_at DATETIME(3) NOT NULL,
    consumed_at DATETIME(3) NULL,
    created_at DATETIME(3) NOT NULL,
    PRIMARY KEY (id),
    KEY idx_auth_sms_lookup (phone, purpose, id),
    KEY idx_auth_sms_created (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS auth_rate_counters (
    counter_key VARCHAR(128) NOT NULL,
    hits INT UNSIGNED NOT NULL,
    window_start DATETIME(3) NOT NULL,
    PRIMARY KEY (counter_key),
    KEY idx_auth_rate_window (window_start)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS auth_wechat_states (
    state VARCHAR(64) NOT NULL,
    ticket_hash CHAR(64) NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'pending',
    user_id BIGINT UNSIGNED NULL,
    ip VARCHAR(64) NULL,
    expires_at DATETIME(3) NOT NULL,
    created_at DATETIME(3) NOT NULL,
    updated_at DATETIME(3) NOT NULL,
    consumed_at DATETIME(3) NULL,
    PRIMARY KEY (state),
    KEY idx_auth_wechat_expires (expires_at),
    KEY idx_auth_wechat_status (status),
    CONSTRAINT fk_auth_wechat_user FOREIGN KEY (user_id) REFERENCES auth_users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS auth_events (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id BIGINT UNSIGNED NULL,
    event VARCHAR(32) NOT NULL,
    ip VARCHAR(64) NULL,
    detail VARCHAR(255) NULL,
    created_at DATETIME(3) NOT NULL,
    PRIMARY KEY (id),
    KEY idx_auth_events_user (user_id, id),
    KEY idx_auth_events_created (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

async function bootstrap(): Promise<Pool> {
  const cfg = mysqlConfig();
  const connectionBase = {
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    connectTimeout: 5000,
    allowPublicKeyRetrieval: cfg.allowPublicKeyRetrieval,
    ...(cfg.ssl ? { ssl: cfg.ssl } : {}),
  };

  // 本地开发允许自动建库；托管数据库账号没有建库权限时忽略这一步，后续连接会给出明确报错。
  try {
    const admin = await mysql.createConnection(connectionBase);
    try {
      await admin.query(
        `CREATE DATABASE IF NOT EXISTS \`${cfg.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
      );
    } finally {
      await admin.end();
    }
  } catch (error) {
    const code = (error as { code?: string }).code;
    const ignorable = new Set([
      "ER_DBACCESS_DENIED_ERROR",
      "ER_SPECIFIC_ACCESS_DENIED_ERROR",
      "ER_ACCESS_DENIED_ERROR",
    ]);
    if (!code || !ignorable.has(code)) throw error;
  }

  const pool = mysql.createPool({
    ...connectionBase,
    database: cfg.database,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    enableKeepAlive: true,
    charset: "utf8mb4",
    timezone: "Z",
  });

  try {
    for (const statement of SCHEMA) await pool.query(statement);
    await migrateAuthSchema(pool);
  } catch (error) {
    await pool.end().catch(() => undefined);
    throw error;
  }
  return pool;
}

/** 已有数据库增量迁移：补充用户名（登录账号）列与唯一索引。 */
async function migrateAuthSchema(pool: Pool): Promise<void> {
  const [columns] = await pool.query<RowDataPacket[]>("SHOW COLUMNS FROM auth_users LIKE 'username'");
  if (!columns.length) {
    await pool.query("ALTER TABLE auth_users ADD COLUMN username VARCHAR(64) NULL AFTER id");
  }
  const [indexes] = await pool.query<RowDataPacket[]>(
    "SHOW INDEX FROM auth_users WHERE Key_name = 'uk_auth_users_username'",
  );
  if (!indexes.length) {
    await pool.query("ALTER TABLE auth_users ADD UNIQUE KEY uk_auth_users_username (username)");
  }
}

/** 获取认证库连接池；首次调用时建库（如权限允许）并确保表结构存在。 */
export async function authPool(): Promise<Pool> {
  if (authGlobals.__smartAiAuthPool) return authGlobals.__smartAiAuthPool;
  if (!bootstrapping) {
    bootstrapping = bootstrap()
      .then((pool) => {
        authGlobals.__smartAiAuthPool = pool;
        return pool;
      })
      .catch((error: unknown) => {
        bootstrapping = null;
        throw error;
      });
  }
  return bootstrapping;
}

/** 供初始化脚本与测试收尾时关闭连接池。 */
export async function closeAuthPool(): Promise<void> {
  const pool = authGlobals.__smartAiAuthPool;
  authGlobals.__smartAiAuthPool = undefined;
  bootstrapping = null;
  if (pool) await pool.end();
}

/** 事务包装：回调内不要吞掉异常，否则无法触发回滚。 */
export async function withTransaction<T>(work: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const pool = await authPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback().catch(() => undefined);
    throw error;
  } finally {
    conn.release();
  }
}

export type { PoolConnection, ResultSetHeader, RowDataPacket };
