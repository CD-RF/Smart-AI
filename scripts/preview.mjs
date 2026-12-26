import { spawn } from "node:child_process";

const port = process.argv[2] ?? "3108";
if (!/^\d{4,5}$/.test(port) || Number(port) > 65535) throw new Error("请输入有效端口。");
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", port], {
  stdio: "inherit",
  env: {
    ...process.env,
    SMART_AI_LOCAL_PREVIEW: "true",
    SMART_AI_DB_PATH: ":memory:",
    DEEPSEEK_API_KEY: "",
    DEEPSEEK_BASE_URL: "",
    DASHSCOPE_API_KEY: "",
    WEB_SEARCH_DISABLED: "true",
    ADMIN_TOKEN: "",
  },
});
child.on("exit", (code) => { process.exitCode = code ?? 1; });
