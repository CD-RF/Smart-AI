import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** 端到端测试共用的已登录会话文件与测试账号，路径放在系统临时目录，避免写入仓库。 */
export const AUTH_STATE_FILE = path.join(os.tmpdir(), "smart-ai-e2e-auth-state.json");
export const E2E_USER_PHONE = "19900000001";

let loaded = false;

/** 本地运行时从 .env.local 补齐环境变量（已存在的进程变量优先，方便 CI 覆盖）。 */
export function loadLocalEnv(): void {
  if (loaded) return;
  loaded = true;
  const file = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    const key = match[1];
    if (process.env[key] !== undefined) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

/** 供 Playwright webServer 注入的 MySQL 连接参数（与全局初始化使用同一套值）。 */
export function mysqlTestEnv(): Record<string, string> {
  loadLocalEnv();
  return {
    MYSQL_HOST: process.env.MYSQL_HOST || "127.0.0.1",
    MYSQL_PORT: process.env.MYSQL_PORT || "3306",
    MYSQL_USER: process.env.MYSQL_USER || "root",
    MYSQL_PASSWORD: process.env.MYSQL_PASSWORD ?? "",
    MYSQL_DATABASE: process.env.MYSQL_DATABASE || "smart_ai",
  };
}
