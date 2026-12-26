import { createHash, createHmac, randomUUID } from "node:crypto";
import { authConfig, type SmsProviderName, type SmsSettings } from "./config";

export class SmsSendError extends Error {
  readonly provider: SmsProviderName;
  readonly detail: string;

  constructor(provider: SmsProviderName, message: string, detail = "") {
    super(message);
    this.name = "SmsSendError";
    this.provider = provider;
    this.detail = detail;
  }
}

export type SmsDelivery = {
  provider: SmsProviderName;
  messageId: string;
};

const REQUEST_TIMEOUT_MS = 8000;

/** 当前环境可用的短信通道；生产环境未配置真实服务商时返回 null。 */
export function smsProviderStatus(): { provider: SmsProviderName | null; configured: boolean } {
  const provider = authConfig().sms.provider;
  return { provider, configured: provider !== null };
}

export async function sendVerificationSms(phone: string, code: string): Promise<SmsDelivery> {
  const sms = authConfig().sms;
  switch (sms.provider) {
    case "aliyun":
      return sendViaAliyun(sms, phone, code);
    case "aliyun_dypns":
      return sendViaAliyunDypns(sms, phone, code);
    case "tencent":
      return sendViaTencent(sms, phone, code);
    case "console":
      console.info(`[sms:console] 开发模式验证码 phone=${phone.slice(0, 3)}****${phone.slice(-4)} code=${code}`);
      return { provider: "console", messageId: "console" };
    default:
      throw new SmsSendError("console", "短信服务未配置");
  }
}

/* ------------------------------------------------------------------ */
/* 阿里云短信（短信服务 dysmsapi，RPC 签名）                             */
/* ------------------------------------------------------------------ */

function percentEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

type AliyunRpcPayload = {
  Code?: string;
  Message?: string;
  RequestId?: string;
  BizId?: string;
  Model?: { BizId?: string; SmsRequestId?: string; VerifyCode?: string };
};

/** 阿里云 RPC 风格接口通用调用（HMAC-SHA1 签名 + 表单 POST），dysmsapi 与 dypnsapi 共用。 */
async function callAliyunRpc(options: {
  provider: SmsProviderName;
  endpoint: string;
  accessKeyId: string;
  accessKeySecret: string;
  action: string;
  version: string;
  params: Record<string, string>;
  label: string;
}): Promise<AliyunRpcPayload> {
  const { provider, endpoint, accessKeyId, accessKeySecret, action, version, params, label } = options;
  const all: Record<string, string> = {
    AccessKeyId: accessKeyId,
    Action: action,
    Format: "JSON",
    SignatureMethod: "HMAC-SHA1",
    SignatureNonce: randomUUID(),
    SignatureVersion: "1.0",
    Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    Version: version,
    ...params,
  };
  const canonicalized = Object.keys(all)
    .sort()
    .map((key) => `${percentEncode(key)}=${percentEncode(all[key])}`)
    .join("&");
  const stringToSign = `POST&${percentEncode("/")}&${percentEncode(canonicalized)}`;
  const signature = createHmac("sha1", `${accessKeySecret}&`).update(stringToSign).digest("base64");
  const body = `${canonicalized}&Signature=${percentEncode(signature)}`;

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });
    const payload = (await response.json()) as AliyunRpcPayload;
    if (!response.ok) {
      throw new SmsSendError(provider, `${label}接口返回异常`, `HTTP ${response.status}`);
    }
    return payload;
  } catch (error) {
    if (error instanceof SmsSendError) throw error;
    throw new SmsSendError(provider, `${label}接口请求失败`, error instanceof Error ? error.message : String(error));
  }
}

async function sendViaAliyun(sms: SmsSettings, phone: string, code: string): Promise<SmsDelivery> {
  const { accessKeyId, accessKeySecret, signName, templateCode, templateParam, regionId, endpoint } = sms.aliyun;
  const payload = await callAliyunRpc({
    provider: "aliyun",
    endpoint,
    accessKeyId,
    accessKeySecret,
    action: "SendSms",
    version: "2017-05-25",
    label: "阿里云短信",
    params: {
      PhoneNumbers: phone,
      RegionId: regionId,
      SignName: signName,
      TemplateCode: templateCode,
      TemplateParam: JSON.stringify({ [templateParam]: code }),
    },
  });
  if (payload.Code !== "OK") {
    throw new SmsSendError("aliyun", "阿里云短信发送失败", `${payload.Code ?? "unknown"}: ${payload.Message ?? ""}`);
  }
  return { provider: "aliyun", messageId: payload.BizId || payload.RequestId || "aliyun" };
}

/**
 * 阿里云号码认证服务 · 短信认证（dypnsapi.SendSmsVerifyCode）。
 * 验证码仍由本项目生成、存哈希并校验，这里只负责把已生成的 code 与有效期（分钟）交给模板发送。
 */
async function sendViaAliyunDypns(sms: SmsSettings, phone: string, code: string): Promise<SmsDelivery> {
  const {
    accessKeyId,
    accessKeySecret,
    signName,
    templateCode,
    templateParam,
    minutesParam,
    regionId,
    dypnsEndpoint,
  } = sms.aliyun;
  const minutes = Math.max(1, Math.ceil(sms.ttlSeconds / 60));
  const payload = await callAliyunRpc({
    provider: "aliyun_dypns",
    endpoint: dypnsEndpoint,
    accessKeyId,
    accessKeySecret,
    action: "SendSmsVerifyCode",
    version: "2017-05-25",
    label: "阿里云短信认证",
    params: {
      PhoneNumber: phone,
      RegionId: regionId,
      SignName: signName,
      TemplateCode: templateCode,
      TemplateParam: JSON.stringify({ [templateParam]: code, [minutesParam]: String(minutes) }),
    },
  });
  if (payload.Code !== "OK") {
    throw new SmsSendError(
      "aliyun_dypns",
      "阿里云短信认证发送失败",
      `${payload.Code ?? "unknown"}: ${payload.Message ?? ""}`,
    );
  }
  return {
    provider: "aliyun_dypns",
    messageId: payload.Model?.BizId || payload.Model?.SmsRequestId || payload.RequestId || "aliyun_dypns",
  };
}

/* ------------------------------------------------------------------ */
/* 腾讯云短信（sms 2021-01-11，TC3-HMAC-SHA256 签名）                    */
/* ------------------------------------------------------------------ */

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function hmacSha256(key: string | Buffer, value: string): Buffer {
  return createHmac("sha256", key).update(value).digest();
}

async function sendViaTencent(sms: SmsSettings, phone: string, code: string): Promise<SmsDelivery> {
  const { secretId, secretKey, sdkAppId, signName, templateId, region, endpoint } = sms.tencent;
  const url = new URL(endpoint);
  const host = url.host;
  const service = "sms";
  const action = "SendSms";
  const version = "2021-01-11";
  const contentType = "application/json; charset=utf-8";
  const timestamp = Math.floor(Date.now() / 1000);
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10);
  const payload = JSON.stringify({
    PhoneNumberSet: [`+86${phone}`],
    SmsSdkAppId: sdkAppId,
    SignName: signName,
    TemplateId: templateId,
    TemplateParamSet: [code],
  });

  const canonicalHeaders = `content-type:${contentType}\nhost:${host}\nx-tc-action:${action.toLowerCase()}\n`;
  const signedHeaders = "content-type;host;x-tc-action";
  const canonicalRequest = ["POST", url.pathname || "/", "", canonicalHeaders, signedHeaders, sha256Hex(payload)].join("\n");
  const credentialScope = `${date}/${service}/tc3_request`;
  const stringToSign = ["TC3-HMAC-SHA256", String(timestamp), credentialScope, sha256Hex(canonicalRequest)].join("\n");
  const secretDate = hmacSha256(`TC3${secretKey}`, date);
  const secretService = hmacSha256(secretDate, service);
  const secretSigning = hmacSha256(secretService, "tc3_request");
  const signature = createHmac("sha256", secretSigning).update(stringToSign).digest("hex");
  const authorization = `TC3-HMAC-SHA256 Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  type TencentResponse = {
    Response?: {
      SendStatusSet?: Array<{ Code?: string; Message?: string; SerialNo?: string }>;
      Error?: { Code?: string; Message?: string };
      RequestId?: string;
    };
  };
  let data: TencentResponse;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Type": contentType,
        Host: host,
        "X-TC-Action": action,
        "X-TC-Timestamp": String(timestamp),
        "X-TC-Version": version,
        "X-TC-Region": region,
      },
      body: payload,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });
    data = (await response.json()) as TencentResponse;
    if (!response.ok) {
      throw new SmsSendError("tencent", "腾讯云短信接口返回异常", `HTTP ${response.status}`);
    }
  } catch (error) {
    if (error instanceof SmsSendError) throw error;
    throw new SmsSendError("tencent", "腾讯云短信接口请求失败", error instanceof Error ? error.message : String(error));
  }
  const result = data.Response;
  if (result?.Error) {
    throw new SmsSendError("tencent", "腾讯云短信发送失败", `${result.Error.Code ?? "unknown"}: ${result.Error.Message ?? ""}`);
  }
  const status = result?.SendStatusSet?.[0];
  if (!status || status.Code !== "Ok") {
    throw new SmsSendError("tencent", "腾讯云短信发送失败", `${status?.Code ?? "unknown"}: ${status?.Message ?? ""}`);
  }
  return { provider: "tencent", messageId: status.SerialNo || result?.RequestId || "tencent" };
}
