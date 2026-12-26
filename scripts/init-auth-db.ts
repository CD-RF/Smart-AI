/**
 * 初始化账号系统数据库：按 MYSQL_* 配置建库（如权限允许）并创建认证相关表。
 * 可重复执行；应用首次访问也会自动完成同样的初始化。
 *
 * 用法：npm run auth:init-db
 */
import { loadLocalEnv } from "./env";
import { mysqlConfig } from "@/lib/auth/config";
import { authPool, closeAuthPool, type RowDataPacket } from "@/lib/auth/db";

loadLocalEnv();

async function main() {
  const cfg = mysqlConfig();
  const pool = await authPool();
  const [rows] = await pool.query<RowDataPacket[]>("SHOW TABLES LIKE 'auth\\_%'");
  console.info(
    `[auth] 账号数据库已就绪：${cfg.user}@${cfg.host}:${cfg.port}/${cfg.database}，认证相关表 ${rows.length} 张`,
  );
  await closeAuthPool();
}

main().catch(async (error: unknown) => {
  console.error("[auth] 初始化账号数据库失败：", error instanceof Error ? error.message : error);
  await closeAuthPool().catch(() => undefined);
  process.exitCode = 1;
});
