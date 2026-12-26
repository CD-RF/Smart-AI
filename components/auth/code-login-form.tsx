"use client";

import { useState } from "react";
import { Smartphone } from "lucide-react";
import { ApiError, postAuth, type AuthUser } from "@/lib/auth/client";
import { normalizePhone, phoneError, smsCodeError } from "@/lib/auth/validation";
import type { AgreementKind } from "./agreement-dialog";
import { AuthAlert, Spinner, TextField, type AuthSuccessInfo } from "./auth-ui";
import { SmsCodeInput } from "./sms-code-input";

type Props = {
  phone: string;
  onPhoneChange: (value: string) => void;
  onSwitchToPassword: () => void;
  onAuthenticated: (user: AuthUser, info: AuthSuccessInfo) => void;
  onOpenAgreement: (kind: AgreementKind) => void;
};

export function CodeLoginForm({ phone, onPhoneChange, onSwitchToPassword, onAuthenticated, onOpenAgreement }: Props) {
  const [code, setCode] = useState("");
  const [remember, setRemember] = useState(true);
  const [errors, setErrors] = useState<{ phone?: string; code?: string }>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function setFieldError(field: "phone" | "code", message?: string) {
    setErrors((prev) => ({ ...prev, [field]: message }));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const nextErrors: { phone?: string; code?: string } = {};
    const phoneMsg = phoneError(phone);
    if (phoneMsg) nextErrors.phone = phoneMsg;
    const codeMsg = smsCodeError(code);
    if (codeMsg) nextErrors.code = codeMsg;
    setErrors(nextErrors);
    if (phoneMsg || codeMsg) return;

    setBanner(null);
    setSubmitting(true);
    try {
      const result = await postAuth<{ user: AuthUser; isNewUser: boolean }>("/api/auth/login/code", {
        phone: normalizePhone(phone),
        code: code.trim(),
        remember,
      });
      onAuthenticated(result.user, {
        title: result.isNewUser ? "账号已创建" : "登录成功",
        message: result.isNewUser ? "验证通过，已为您创建账号，正在进入…" : "登录成功，正在进入…",
      });
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.field === "phone" || error.field === "code") setFieldError(error.field, error.message);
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
        <h2>手机验证码登录</h2>
        <p>未注册的手机号验证通过后，会自动为您创建账号。</p>
      </div>
      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        {banner ? <AuthAlert tone="error" message={banner} /> : null}
        <TextField
          id="login-code-phone"
          label="手机号"
          icon={<Smartphone size={17} />}
          error={errors.phone}
          inputProps={{
            name: "phone",
            type: "tel",
            inputMode: "numeric",
            autoComplete: "tel",
            maxLength: 11,
            placeholder: "请输入 11 位手机号",
            value: phone,
            onChange: (event) => {
              onPhoneChange(event.target.value.replace(/[^\d+\s-]/g, "").slice(0, 16));
              if (errors.phone) setFieldError("phone", undefined);
            },
            onBlur: () => {
              if (phone.trim()) setFieldError("phone", phoneError(phone) ?? undefined);
            },
          }}
        />
        <SmsCodeInput
          id="login-code-code"
          phone={phone}
          purpose="login"
          value={code}
          onChange={(value) => {
            setCode(value);
            if (errors.code) setFieldError("code", undefined);
          }}
          onBlur={() => {
            if (code.trim()) setFieldError("code", smsCodeError(code) ?? undefined);
          }}
          error={errors.code}
          onPhoneError={(message) => setFieldError("phone", message)}
          disabled={submitting}
        />
        <div className="auth-row">
          <label className="auth-check">
            <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
            <span>在这台设备上保持登录</span>
          </label>
          <button type="button" className="auth-text-button" onClick={onSwitchToPassword}>
            用密码登录
          </button>
        </div>
        <button type="submit" className="primary-button auth-submit" disabled={submitting}>
          {submitting ? (
            <>
              <Spinner />
              登录中…
            </>
          ) : (
            "登录 / 注册"
          )}
        </button>
        <p className="auth-field-hint">
          登录即表示同意
          <button type="button" className="auth-inline-link" onClick={() => onOpenAgreement("terms")}>
            《用户服务协议》
          </button>
          和
          <button type="button" className="auth-inline-link" onClick={() => onOpenAgreement("privacy")}>
            《隐私政策》
          </button>
          。
        </p>
      </form>
    </div>
  );
}
