/** 认证流程内可预期的业务错误：带 HTTP 状态码、机器可读 code 与可直接展示的中文提示。 */
export class AuthError extends Error {
  readonly status: number;
  readonly code: string;
  readonly field?: string;
  readonly retryAfter?: number;

  constructor(
    status: number,
    code: string,
    message: string,
    options: { field?: string; retryAfter?: number } = {},
  ) {
    super(message);
    this.name = "AuthError";
    this.status = status;
    this.code = code;
    this.field = options.field;
    this.retryAfter = options.retryAfter;
  }
}

export function isAuthError(error: unknown): error is AuthError {
  return error instanceof AuthError;
}
