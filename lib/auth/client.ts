/**
 * 浏览器端认证请求封装：统一解析后端错误结构，网络异常给出可行动的中文提示。
 * 只被客户端组件引用，不依赖任何服务端模块。
 */

export type AuthUser = {
  id: number;
  nickname: string;
  avatarUrl: string | null;
  phoneMasked: string | null;
  hasPassword: boolean;
  createdAt: string;
};

type ErrorPayload = {
  ok?: boolean;
  code?: string;
  message?: string;
  field?: string;
  retryAfter?: number;
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly field?: string;
  readonly retryAfter?: number;

  constructor(status: number, code: string, message: string, options: { field?: string; retryAfter?: number } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.field = options.field;
    this.retryAfter = options.retryAfter;
  }
}

async function toApiError(response: Response): Promise<ApiError> {
  let payload: ErrorPayload = {};
  try {
    payload = (await response.json()) as ErrorPayload;
  } catch {
    // 非 JSON 响应（如反向代理错误页）走兜底文案
  }
  const fallback =
    response.status === 429
      ? "操作过于频繁，请稍后再试。"
      : response.status >= 500
        ? "服务暂时不可用，请稍后重试。"
        : "操作没有成功，请稍后重试。";
  return new ApiError(response.status, payload.code ?? "request_failed", payload.message ?? fallback, {
    field: payload.field,
    retryAfter: payload.retryAfter,
  });
}

export async function postAuth<T>(url: string, body: unknown, init?: { signal?: AbortSignal }): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
      cache: "no-store",
      signal: init?.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(0, "network_error", "网络连接失败，请检查网络后重试。");
  }
  if (!response.ok) throw await toApiError(response);
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError(response.status, "invalid_response", "服务返回异常，请稍后重试。");
  }
}

export async function getAuth<T>(url: string, init?: { signal?: AbortSignal }): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      signal: init?.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(0, "network_error", "网络连接失败，请检查网络后重试。");
  }
  if (!response.ok) throw await toApiError(response);
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError(response.status, "invalid_response", "服务返回异常，请稍后重试。");
  }
}
