import { appOrigin, wechatCredentials } from "./config";
import { AuthError } from "./errors";

export type WechatProfile = {
  openid: string;
  unionid: string | null;
  nickname: string;
  avatarUrl: string | null;
};

const WECHAT_TIMEOUT_MS = 8000;

/** 微信 API 根地址：默认官方域名，仅在接入代理或沙箱环境时通过 WECHAT_API_BASE 覆盖。 */
function wechatApiBase(): string {
  return (process.env.WECHAT_API_BASE?.trim() || "https://api.weixin.qq.com").replace(/\/+$/, "");
}

export function wechatStatus(): { configured: boolean } {
  return { configured: wechatCredentials() !== null };
}

/**
 * 公网回调根地址：优先 APP_ORIGIN；否则读取反向代理传来的协议与主机。
 * Caddy / Nginx 默认会带 X-Forwarded-Proto 与 X-Forwarded-Host。
 */
export function resolvePublicOrigin(request: Request): string {
  const configured = appOrigin();
  if (configured) return configured;
  const headers = request.headers;
  const proto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase() || "https";
  const host = headers.get("x-forwarded-host")?.split(",")[0]?.trim() || headers.get("host")?.trim();
  if (host && /^[A-Za-z0-9.\-:[\]]+$/.test(host)) return `${proto === "http" ? "http" : "https"}://${host}`;
  try {
    return new URL(request.url).origin;
  } catch {
    return "";
  }
}

export function resolveWechatRedirectUri(request: Request): string {
  const explicit = process.env.WECHAT_OPEN_REDIRECT_URI?.trim();
  if (explicit) return explicit;
  const origin = resolvePublicOrigin(request);
  return origin ? `${origin}/api/auth/wechat/callback` : "";
}

/** 微信开放平台「网站应用」扫码登录授权地址。 */
export function buildWechatAuthorizeUrl(state: string, redirectUri: string): string | null {
  const creds = wechatCredentials();
  if (!creds) return null;
  const params = new URLSearchParams({
    appid: creds.appId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "snsapi_login",
    state,
  });
  return `https://open.weixin.qq.com/connect/qrconnect?${params.toString()}#wechat_redirect`;
}

function sanitizeWechatNickname(value: unknown): string {
  const cleaned = String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
  const chars = Array.from(cleaned).slice(0, 20).join("");
  return chars || "微信用户";
}

function normalizeWechatAvatar(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  if (!raw || !/^https?:\/\//i.test(raw)) return null;
  // 微信头像常见为 http://thirdwx.qlogo.cn/...，升级为 https 避免页面混合内容被拦截。
  const https = raw.replace(/^http:\/\//i, "https://");
  return https.length <= 512 ? https : null;
}

/** 用授权 code 换取 openid 与用户资料（服务端直连微信 API，凭据不出服务器）。 */
export async function exchangeWechatCode(code: string): Promise<WechatProfile> {
  const creds = wechatCredentials();
  if (!creds) throw new AuthError(503, "wechat_unavailable", "微信登录暂未开通，请使用其他方式登录。");

  type TokenResponse = {
    access_token?: string;
    openid?: string;
    unionid?: string;
    errcode?: number;
    errmsg?: string;
  };
  let token: TokenResponse;
  try {
    const url = new URL(`${wechatApiBase()}/sns/oauth2/access_token`);
    url.search = new URLSearchParams({
      appid: creds.appId,
      secret: creds.appSecret,
      code,
      grant_type: "authorization_code",
    }).toString();
    const response = await fetch(url, { signal: AbortSignal.timeout(WECHAT_TIMEOUT_MS), cache: "no-store" });
    token = (await response.json()) as TokenResponse;
  } catch (error) {
    console.error("[auth] 微信 access_token 请求失败", error instanceof Error ? error.message : error);
    throw new AuthError(502, "wechat_exchange_failed", "微信授权失败，请稍后重试。");
  }
  if (!token.access_token || !token.openid) {
    console.error("[auth] 微信 access_token 返回异常", token.errcode, token.errmsg);
    throw new AuthError(502, "wechat_exchange_failed", "微信授权失败，请重新扫码。");
  }

  type InfoResponse = { nickname?: string; headimgurl?: string; unionid?: string; errcode?: number; errmsg?: string };
  let info: InfoResponse = {};
  try {
    const url = new URL(`${wechatApiBase()}/sns/userinfo`);
    url.search = new URLSearchParams({
      access_token: token.access_token,
      openid: token.openid,
      lang: "zh_CN",
    }).toString();
    const response = await fetch(url, { signal: AbortSignal.timeout(WECHAT_TIMEOUT_MS), cache: "no-store" });
    info = (await response.json()) as InfoResponse;
    if (info.errcode) {
      console.warn("[auth] 获取微信用户资料失败，仅使用 openid 登录", info.errcode, info.errmsg);
      info = {};
    }
  } catch (error) {
    console.warn("[auth] 获取微信用户资料超时，仅使用 openid 登录", error instanceof Error ? error.message : error);
  }

  return {
    openid: String(token.openid),
    unionid: token.unionid ?? info.unionid ?? null,
    nickname: sanitizeWechatNickname(info.nickname),
    avatarUrl: normalizeWechatAvatar(info.headimgurl),
  };
}
