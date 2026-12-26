/**
 * 认证相关配置统一从环境变量读取：数据库、短信、微信与登录策略都不写死在代码里。
 * 必填项与示例值见 .env.example；凭据只通过部署环境注入，不随仓库分发。
 */

function text(key: string): string {
  return process.env[key]?.trim() ?? "";
}

function integer(key: string, fallback: number, min: number, max: number): number {
  const raw = text(key);
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

/**
 * aliyun         -> 阿里云短信服务 dysmsapi.SendSms（模板 CODE 形如 SMS_xxx）
 * aliyun_dypns   -> 阿里云号码认证服务 · 短信认证 dypnsapi.SendSmsVerifyCode（模板编号为纯数字，如 100001）
 * tencent        -> 腾讯云短信
 * console        -> 仅本地开发
 */
export type SmsProviderName = "aliyun" | "aliyun_dypns" | "tencent" | "console";

export type SmsSettings = {
  provider: SmsProviderName | null;
  ttlSeconds: number;
  intervalSeconds: number;
  maxPerHour: number;
  maxPerDay: number;
  ipMaxPerHour: number;
  ipMaxPerDay: number;
  maxVerifyAttempts: number;
  aliyun: {
    accessKeyId: string;
    accessKeySecret: string;
    signName: string;
    templateCode: string;
    templateParam: string;
    minutesParam: string;
    regionId: string;
    endpoint: string;
    dypnsEndpoint: string;
  };
  tencent: {
    secretId: string;
    secretKey: string;
    sdkAppId: string;
    signName: string;
    templateId: string;
    region: string;
    endpoint: string;
  };
};

function completeSmsProvider(name: SmsProviderName, sms: Omit<SmsSettings, "provider">): boolean {
  if (name === "aliyun" || name === "aliyun_dypns") {
    const { accessKeyId, accessKeySecret, signName, templateCode } = sms.aliyun;
    return Boolean(accessKeyId && accessKeySecret && signName && templateCode);
  }
  if (name === "tencent") {
    const { secretId, secretKey, sdkAppId, signName, templateId } = sms.tencent;
    return Boolean(secretId && secretKey && sdkAppId && signName && templateId);
  }
  // console 只用于本地开发；生产环境即使显式指定也不启用，避免验证码被写进日志。
  return process.env.NODE_ENV !== "production";
}

export function authConfig() {
  const baseSms: Omit<SmsSettings, "provider"> = {
    ttlSeconds: integer("SMS_CODE_TTL_SECONDS", 300, 60, 1800),
    intervalSeconds: integer("SMS_SEND_INTERVAL_SECONDS", 60, 30, 600),
    maxPerHour: integer("SMS_MAX_PER_HOUR", 5, 1, 60),
    maxPerDay: integer("SMS_MAX_PER_DAY", 10, 1, 200),
    ipMaxPerHour: integer("SMS_IP_MAX_PER_HOUR", 20, 1, 500),
    ipMaxPerDay: integer("SMS_IP_MAX_PER_DAY", 50, 1, 2000),
    maxVerifyAttempts: integer("SMS_VERIFY_MAX_ATTEMPTS", 5, 3, 10),
    aliyun: {
      accessKeyId: text("ALIYUN_SMS_ACCESS_KEY_ID"),
      accessKeySecret: text("ALIYUN_SMS_ACCESS_KEY_SECRET"),
      signName: text("ALIYUN_SMS_SIGN_NAME"),
      templateCode: text("ALIYUN_SMS_TEMPLATE_CODE"),
      templateParam: text("ALIYUN_SMS_TEMPLATE_PARAM") || "code",
      minutesParam: text("ALIYUN_SMS_MINUTES_PARAM") || "min",
      regionId: text("ALIYUN_SMS_REGION_ID") || "cn-hangzhou",
      endpoint: text("ALIYUN_SMS_ENDPOINT") || "https://dysmsapi.aliyuncs.com",
      dypnsEndpoint: text("ALIYUN_DYPNS_ENDPOINT") || "https://dypnsapi.aliyuncs.com",
    },
    tencent: {
      secretId: text("TENCENT_SMS_SECRET_ID"),
      secretKey: text("TENCENT_SMS_SECRET_KEY"),
      sdkAppId: text("TENCENT_SMS_SDK_APP_ID"),
      signName: text("TENCENT_SMS_SIGN_NAME"),
      templateId: text("TENCENT_SMS_TEMPLATE_ID"),
      region: text("TENCENT_SMS_REGION") || "ap-guangzhou",
      endpoint: text("TENCENT_SMS_ENDPOINT") || "https://sms.tencentcloudapi.com",
    },
  };

  const explicit = text("SMS_PROVIDER").toLowerCase();
  let provider: SmsProviderName | null = null;
  if (explicit === "aliyun" || explicit === "aliyun_dypns" || explicit === "tencent" || explicit === "console") {
    provider = completeSmsProvider(explicit, baseSms) ? explicit : null;
  } else if (explicit) {
    provider = null;
  } else if (completeSmsProvider("aliyun_dypns", baseSms) && /^\d+$/.test(baseSms.aliyun.templateCode)) {
    // 号码认证服务的验证码模板编号是纯数字（如 100001），短信服务的模板 CODE 形如 SMS_xxx。
    provider = "aliyun_dypns";
  } else if (completeSmsProvider("aliyun", baseSms)) {
    provider = "aliyun";
  } else if (completeSmsProvider("tencent", baseSms)) {
    provider = "tencent";
  } else if (completeSmsProvider("console", baseSms)) {
    provider = "console";
  }

  return {
    sessionTtlDays: integer("AUTH_SESSION_DAYS", 7, 1, 90),
    rememberTtlDays: integer("AUTH_SESSION_REMEMBER_DAYS", 30, 1, 180),
    passwordMaxAttempts: integer("AUTH_PASSWORD_MAX_ATTEMPTS", 5, 3, 20),
    passwordLockMinutes: integer("AUTH_PASSWORD_LOCK_MINUTES", 15, 1, 1440),
    passwordIpMaxAttempts: integer("AUTH_PASSWORD_IP_MAX_ATTEMPTS", 30, 5, 200),
    wechatStateTtlSeconds: integer("WECHAT_STATE_TTL_SECONDS", 300, 60, 900),
    // 可选：阿里云号码检测（MobileDetect，云市场/号码认证产品需另行开通），用同一对 AccessKey 调用。
    // 未开启时真实号码核验由「号段规则 + 短信验证码实际收取」完成，不产生额外费用。
    phoneDetect: {
      provider:
        text("PHONE_DETECT_PROVIDER").toLowerCase() === "aliyun" &&
        Boolean(text("ALIYUN_SMS_ACCESS_KEY_ID") && text("ALIYUN_SMS_ACCESS_KEY_SECRET"))
          ? ("aliyun" as const)
          : null,
      endpoint: text("ALIYUN_PHONE_DETECT_ENDPOINT") || "https://cloudauth.aliyuncs.com",
    },
    sms: { provider, ...baseSms } satisfies SmsSettings,
  };
}

export function mysqlConfig() {
  const database = text("MYSQL_DATABASE") || "smart_ai";
  if (!/^[A-Za-z0-9_]+$/.test(database)) {
    throw new Error("MYSQL_DATABASE 只能包含字母、数字和下划线");
  }
  const sslMode = text("MYSQL_SSL").toLowerCase();
  return {
    host: text("MYSQL_HOST") || "127.0.0.1",
    port: integer("MYSQL_PORT", 3306, 1, 65535),
    user: text("MYSQL_USER") || "root",
    // 密码不做 trim，避免合法空格被吞掉。
    password: process.env.MYSQL_PASSWORD ?? "",
    database,
    // MySQL 8/9 默认使用 caching_sha2_password：本地明文连接需允许向服务端取公钥完成首次认证，
    // 跨主机连接建议设 MYSQL_SSL=true 走 TLS（MYSQL_SSL_VERIFY=false 可跳过证书校验）。
    allowPublicKeyRetrieval: text("MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL").toLowerCase() !== "false",
    ssl:
      sslMode === "true" || sslMode === "1" || sslMode === "required"
        ? { rejectUnauthorized: text("MYSQL_SSL_VERIFY").toLowerCase() !== "false" }
        : undefined,
  };
}

const DEV_SECRET = "smart-ai-local-dev-auth-secret-change-me";

/** 验证码与扫码票据的签名密钥；生产环境必须在环境变量里配置。 */
export function authSecret(): string {
  const secret = text("AUTH_SECRET");
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    console.error("[auth] AUTH_SECRET 未配置：生产环境请设置至少 32 位的随机密钥。");
  }
  return DEV_SECRET;
}

export function wechatCredentials() {
  const appId = text("WECHAT_OPEN_APP_ID");
  const appSecret = text("WECHAT_OPEN_APP_SECRET");
  if (!appId || !appSecret) return null;
  return { appId, appSecret };
}

export function appOrigin(): string {
  return text("APP_ORIGIN").replace(/\/+$/, "");
}
