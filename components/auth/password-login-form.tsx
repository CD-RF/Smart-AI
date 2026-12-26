"use client";

import { useState } from "react";
import { Eye, EyeOff, Lock, UserRound } from "lucide-react";
import { ApiError, postAuth, type AuthUser } from "@/lib/auth/client";
import { accountError } from "@/lib/auth/validation";
import { AuthAlert, Spinner, TextField, type AuthSuccessInfo } from "./auth-ui";

type Props = {
  account: string;
  onAccountChange: (value: string) => void;
  onSwitchToCode: () => void;
  onAuthenticated: (user: AuthUser, info: AuthSuccessInfo) => void;
  notice?: string | null;
};

export function PasswordLoginForm({ account, onAccountChange, onSwitchToCode, onAuthenticated, notice }: Props) {
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [errors, setErrors] = useState<{ account?: string; password?: string }>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function setFieldError(field: "account" | "password", message?: string) {
    setErrors((prev) => ({ ...prev, [field]: message }));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const nextErrors: { account?: string; password?: string } = {};
    const accountMsg = accountError(account);
    if (accountMsg) nextErrors.account = accountMsg;
    if (!password) nextErrors.password = "请输入登录密码";
    setErrors(nextErrors);
    if (accountMsg || !password) return;

    setBanner(null);
    setSubmitting(true);
    try {
      const result = await postAuth<{ user: AuthUser }>("/api/auth/login/password", {
        account: account.trim(),
        password,
        remember,
      });
      onAuthenticated(result.user, { title: "登录成功", message: "登录成功，正在进入…" });
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.field === "account" || error.field === "password") setFieldError(error.field, error.message);
        else setBanner(error.message);
      } else {
        setBanner("登录没有成功，请稍后重试。");
      }
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-panel-inner">
      <div className="auth-panel-head">
        <h2>密码登录</h2>
        <p>使用注册时填写的用户名和密码登录。</p>
      </div>
      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        {banner ? <AuthAlert tone="error" message={banner} /> : null}
        {notice && !banner ? <AuthAlert tone="success" message={notice} /> : null}
        <TextField
          id="login-password-account"
          label="账号"
          icon={<UserRound size={17} />}
          error={errors.account}
          inputProps={{
            name: "account",
            type: "text",
            autoComplete: "username",
            maxLength: 64,
            placeholder: "请输入用户名",
            value: account,
            onChange: (event) => {
              onAccountChange(event.target.value);
              if (errors.account) setFieldError("account", undefined);
            },
            onBlur: () => {
              if (account.trim()) setFieldError("account", accountError(account) ?? undefined);
            },
          }}
        />
        <TextField
          id="login-password-password"
          label="密码"
          icon={<Lock size={17} />}
          error={errors.password}
          inputProps={{
            name: "password",
            type: showPassword ? "text" : "password",
            autoComplete: "current-password",
            maxLength: 64,
            placeholder: "请输入登录密码",
            autoFocus: Boolean(notice),
            value: password,
            onChange: (event) => {
              setPassword(event.target.value);
              if (errors.password) setFieldError("password", undefined);
            },
          }}
          trailing={
            <button
              type="button"
              className="auth-eye"
              onClick={() => setShowPassword((visible) => !visible)}
              aria-label={showPassword ? "隐藏密码" : "显示密码"}
              aria-pressed={showPassword}
              title={showPassword ? "隐藏密码" : "显示密码"}
            >
              {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
            </button>
          }
        />
        <div className="auth-row">
          <label className="auth-check">
            <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
            <span>在这台设备上保持登录</span>
          </label>
          <button type="button" className="auth-text-button" onClick={onSwitchToCode}>
            忘记密码？用验证码登录
          </button>
        </div>
        <button type="submit" className="primary-button auth-submit" disabled={submitting}>
          {submitting ? (
            <>
              <Spinner />
              登录中…
            </>
          ) : (
            "登录"
          )}
        </button>
        <p className="auth-field-hint">为保护账号安全，多次输入错误密码后会临时锁定，届时可使用验证码登录。</p>
      </form>
    </div>
  );
}
