/**
 * 表单校验规则：纯函数、无服务端依赖，登录注册页与 API 共用同一套规则，
 * 避免出现「前端放行、后端拒绝」的口径不一致。
 */

// 大陆手机号：1 开头 11 位，且前三位属于运营商已分配的号段（排除 154、194 等未启用号段）。
export const PHONE_PATTERN = /^1(?:3\d|4[5-9]|5[0-35-9]|6[2567]|7[0-8]|8\d|9[0-35-9])\d{8}$/;
export const SMS_CODE_PATTERN = /^\d{6}$/;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 32;
export const NICKNAME_MAX_LENGTH = 20;
export const USERNAME_MIN_LENGTH = 2;
export const USERNAME_MAX_LENGTH = 20;
export const USERNAME_PATTERN = /^[\u4e00-\u9fa5A-Za-z0-9_]+$/;

export function normalizePhone(raw: unknown): string {
  let value = String(raw ?? "").trim().replace(/[\s-]/g, "");
  if (value.startsWith("+86")) value = value.slice(3);
  else if (value.startsWith("86") && value.length === 13) value = value.slice(2);
  return value;
}

export function phoneError(raw: unknown): string | null {
  const phone = normalizePhone(raw);
  if (!phone) return "请输入手机号";
  if (/^1\d{10}$/.test(phone) && !PHONE_PATTERN.test(phone)) return "该手机号号段不存在，请输入正确的 11 位手机号";
  if (!PHONE_PATTERN.test(phone)) return "请输入正确的 11 位手机号";
  return null;
}

export function smsCodeError(raw: unknown): string | null {
  const code = String(raw ?? "").trim();
  if (!code) return "请输入短信验证码";
  if (!SMS_CODE_PATTERN.test(code)) return "验证码为 6 位数字";
  return null;
}

export function passwordError(value: unknown): string | null {
  const password = String(value ?? "");
  if (!password) return "请输入密码";
  if (/\s/.test(password)) return "密码不能包含空格";
  if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    return `密码长度需为 ${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} 位`;
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "密码需同时包含字母和数字";
  return null;
}

/** 注册时设置密码的完整规则（与登录时「只检查非空」区分开）。 */
export function newPasswordError(value: unknown): string | null {
  const password = String(value ?? "");
  if (!password) return "请设置登录密码";
  return passwordError(password);
}

/** 0 未输入，1 弱，2 中，3 强；仅用于展示强度条，不参与校验。 */
export function passwordScore(value: string): 0 | 1 | 2 | 3 {
  if (!value) return 0;
  let score = 1;
  if (value.length >= 10) score += 1;
  if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score += 1;
  if (/\d/.test(value) && /[^A-Za-z0-9]/.test(value)) score += 1;
  if (value.length >= 8 && /[A-Za-z]/.test(value) && /\d/.test(value) && /[^A-Za-z0-9]/.test(value)) score = 3;
  return Math.min(3, score) as 1 | 2 | 3;
}

export function nicknameError(raw: unknown): string | null {
  const nickname = String(raw ?? "").trim();
  if (!nickname) return null;
  if (/[\u0000-\u001f\u007f]/.test(nickname)) return "昵称包含不支持的字符";
  if (Array.from(nickname).length > NICKNAME_MAX_LENGTH) return `昵称最多 ${NICKNAME_MAX_LENGTH} 个字`;
  return null;
}

/** 用户名（即登录账号）：必填，2-20 位中文、字母、数字或下划线。 */
export function usernameError(raw: unknown): string | null {
  const username = String(raw ?? "").trim();
  if (!username) return "请输入用户名";
  if (/[\u0000-\u001f\u007f\s]/.test(username)) return "用户名不能包含空格或不支持的字符";
  const length = Array.from(username).length;
  if (length < USERNAME_MIN_LENGTH || length > USERNAME_MAX_LENGTH) {
    return `用户名长度需为 ${USERNAME_MIN_LENGTH}-${USERNAME_MAX_LENGTH} 位`;
  }
  if (!USERNAME_PATTERN.test(username)) return "用户名只能包含中文、字母、数字和下划线";
  return null;
}

/** 密码登录的账号输入：只做非空与长度校验，具体是否存在由服务端统一判断。 */
export function accountError(raw: unknown): string | null {
  const account = String(raw ?? "").trim();
  if (!account) return "请输入账号";
  if (/[\u0000-\u001f\u007f]/.test(account) || account.length > 64) return "账号格式不正确";
  return null;
}

export function maskPhone(phone: string): string {
  const value = normalizePhone(phone);
  if (value.length !== 11) return value;
  return `${value.slice(0, 3)}****${value.slice(7)}`;
}

/** 只允许站内相对路径，防止登录后跳转被利用为开放重定向。 */
export function safeNextPath(value: unknown): string {
  if (typeof value !== "string") return "/";
  const next = value.trim();
  if (!next.startsWith("/") || next.startsWith("//")) return "/";
  if (next.includes("\\") || /[\u0000-\u001f]/.test(next)) return "/";
  if (next.startsWith("/login") || next.startsWith("/register") || next.startsWith("/api/")) return "/";
  return next.length > 200 ? "/" : next;
}

/** 生成随机昵称时用的展示名，不含完整手机号。 */
export function defaultNickname(phone: string): string {
  const last4 = normalizePhone(phone).slice(-4) || "新朋友";
  return `用户${last4}`;
}
