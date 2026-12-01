import { existsSync, readFileSync } from "node:fs";

/**
 * 独立脚本（tsx 运行）不会像 Next 那样自动读取 .env.local，
 * 这里补一个极简加载器：只填空缺的变量，不覆盖已有环境变量，也不打印任何值。
 */
export function loadLocalEnv() {
  for (const file of [".env.local", ".env"]) {
    if (!existsSync(file)) continue;
    let text = "";
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!match) continue;
      const key = match[1];
      if (process.env[key]) continue;
      process.env[key] = match[2].replace(/^["']|["']$/g, "");
    }
  }
}
