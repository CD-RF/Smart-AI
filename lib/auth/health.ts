import { authPool } from "./db";
import { smsProviderStatus } from "./sms";
import { wechatStatus } from "./wechat";

export type AuthHealth = {
  database: "ok" | "unavailable";
  sms: string;
  wechat: "configured" | "unconfigured";
};

/** 部署自检用：只报告通道是否就绪，不暴露任何 Key、密钥或连接串。 */
export async function authHealth(): Promise<AuthHealth> {
  let database: AuthHealth["database"] = "unavailable";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      (async () => {
        const pool = await authPool();
        await pool.query("SELECT 1");
      })(),
      new Promise<never>((_, reject) => {
        // 首次调用包含自动建表，给足时间，避免冷启动时误报不可用。
        timer = setTimeout(() => reject(new Error("auth db probe timeout")), 3000);
      }),
    ]);
    database = "ok";
  } catch (error) {
    console.warn("[auth] 账号数据库自检未通过", error instanceof Error ? error.message : error);
  } finally {
    if (timer) clearTimeout(timer);
  }

  const sms = smsProviderStatus();
  return {
    database,
    sms: sms.configured ? sms.provider ?? "unconfigured" : "unconfigured",
    wechat: wechatStatus().configured ? "configured" : "unconfigured",
  };
}
