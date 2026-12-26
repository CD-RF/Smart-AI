import { createHmac, randomUUID } from "node:crypto";
import { authConfig } from "./config";

export type PhoneExistenceResult = "active" | "empty" | "unknown";

const REQUEST_TIMEOUT_MS = 8000;

function percentEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function phoneDetectEnabled(): boolean {
  return authConfig().phoneDetect.provider !== null;
}

/**
 * 可选的运营商级号码状态核验（阿里云号码检测 MobileDetect，cloudauth）。
 * 未配置 PHONE_DETECT_PROVIDER=aliyun 时直接返回 unknown，由号段校验与短信验证码送达兜底；
 * 接口不可用时同样不阻断流程（返回 unknown 并记录日志），避免第三方故障影响注册。
 */
export async function detectPhoneExistence(phone: string): Promise<PhoneExistenceResult> {
  const cfg = authConfig();
  if (cfg.phoneDetect.provider !== "aliyun") return "unknown";

  const accessKeyId = process.env.ALIYUN_SMS_ACCESS_KEY_ID?.trim() ?? "";
  const accessKeySecret = process.env.ALIYUN_SMS_ACCESS_KEY_SECRET ?? "";
  if (!accessKeyId || !accessKeySecret) return "unknown";

  const params: Record<string, string> = {
    AccessKeyId: accessKeyId,
    Action: "MobileDetect",
    Format: "JSON",
    Mobiles: phone,
    ParamType: "normal",
    SignatureMethod: "HMAC-SHA1",
    SignatureNonce: randomUUID(),
    SignatureVersion: "1.0",
    Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    Version: "2019-03-07",
  };
  const canonicalized = Object.keys(params)
    .sort()
    .map((key) => `${percentEncode(key)}=${percentEncode(params[key])}`)
    .join("&");
  const stringToSign = `POST&${percentEncode("/")}&${percentEncode(canonicalized)}`;
  const signature = createHmac("sha1", `${accessKeySecret}&`).update(stringToSign).digest("base64");
  const body = `${canonicalized}&Signature=${percentEncode(signature)}`;

  type DetectPayload = {
    Code?: string | number;
    Message?: string;
    ResultObject?: {
      Items?: Array<{ BizCode?: string | number; SubCode?: string | number; Mobile?: string }>;
    };
  };

  try {
    const response = await fetch(cfg.phoneDetect.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });
    const payload = (await response.json()) as DetectPayload;
    if (!response.ok || String(payload.Code ?? "") !== "200") {
      console.warn(
        "[auth] 号码检测未完成，改用短信验证核验",
        `HTTP ${response.status}`,
        `${payload.Code ?? "unknown"}: ${payload.Message ?? ""}`,
      );
      return "unknown";
    }
    const item = payload.ResultObject?.Items?.[0];
    if (!item) return "unknown";
    const subCode = String(item.SubCode ?? "");
    const bizCode = String(item.BizCode ?? "");
    // SubCode：101 可用号，102 空号，103 停机，104 沉默号；BizCode：1 在网可用，2 非在网可用，3 无查询结果。
    if (subCode === "102" || subCode === "103") return "empty";
    if (subCode === "101") return "active";
    if (bizCode === "2") return "empty";
    if (bizCode === "1") return "active";
    return "unknown";
  } catch (error) {
    console.warn(
      "[auth] 号码检测请求失败，改用短信验证核验",
      error instanceof Error ? error.message : String(error),
    );
    return "unknown";
  }
}
