"use client";

import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { ApiError, postAuth } from "@/lib/auth/client";
import { maskPhone, normalizePhone, phoneError, smsCodeError } from "@/lib/auth/validation";
import { FieldError } from "./auth-ui";
import { useCountdown } from "./use-countdown";

type Props = {
  id: string;
  phone: string;
  purpose: "login" | "register";
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  error?: string | null;
  onPhoneError: (message: string) => void;
  disabled?: boolean;
};

type SmsSendResponse = {
  cooldownSeconds: number;
  expiresInSeconds: number;
  devCode?: string;
};

/**
 * 验证码输入 + 获取按钮：封装发送中、倒计时、重发冷却、本地联调验证码提示与发送失败提示。
 */
export function SmsCodeInput({ id, phone, purpose, value, onChange, onBlur, error, onPhoneError, disabled }: Props) {
  const [sending, setSending] = useState(false);
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [sentPhone, setSentPhone] = useState<string | null>(null);
  const secondsLeft = useCountdown(cooldownUntil);
  const cooling = secondsLeft > 0;
  const currentPhone = normalizePhone(phone);
  const samePhone = sentPhone === currentPhone;

  async function handleSend() {
    if (sending || cooling || disabled) return;
    setSendError(null);
    setNotice(null);
    const message = phoneError(phone);
    if (message) {
      onPhoneError(message);
      return;
    }
    setSending(true);
    try {
      const result = await postAuth<SmsSendResponse>("/api/auth/sms/send", { phone: currentPhone, purpose });
      setSentPhone(currentPhone);
      setCooldownUntil(Date.now() + result.cooldownSeconds * 1000);
      setDevCode(result.devCode ?? null);
      const minutes = Math.max(1, Math.round(result.expiresInSeconds / 60));
      setNotice(`验证码已发送至 ${maskPhone(currentPhone)}，${minutes} 分钟内有效。`);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.field === "phone") {
          onPhoneError(error.message);
          return;
        }
        setSendError(error.message);
        if (error.status === 429 && error.retryAfter) {
          setCooldownUntil(Date.now() + error.retryAfter * 1000);
        }
      } else {
        setSendError("验证码发送失败，请稍后重试。");
      }
    } finally {
      setSending(false);
    }
  }

  const shownError = error ?? sendError;
  const describedBy =
    [shownError ? `${id}-error` : null, notice ? `${id}-notice` : null, devCode ? `${id}-dev` : null]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <div className="auth-field">
      <label className="auth-label" htmlFor={id}>
        <span>短信验证码</span>
      </label>
      <div className="auth-code-row">
        <div className={`auth-control auth-code-input${shownError ? " is-invalid" : ""}`}>
          <span className="auth-control-icon" aria-hidden="true">
            <ShieldCheck size={17} />
          </span>
          <input
            id={id}
            name="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="6 位数字验证码"
            value={value}
            onChange={(event) => {
              onChange(event.target.value.replace(/\D/g, "").slice(0, 6));
              if (sendError) setSendError(null);
            }}
            onBlur={onBlur}
            aria-invalid={shownError ? true : undefined}
            aria-describedby={describedBy}
          />
        </div>
        <button
          type="button"
          className="auth-code-button"
          onClick={handleSend}
          disabled={sending || cooling || disabled}
        >
          {sending ? "发送中…" : cooling ? `${secondsLeft}s 后重发` : sentPhone ? "重新获取" : "获取验证码"}
        </button>
      </div>
      <FieldError id={`${id}-error`} message={shownError} />
      {samePhone && notice ? (
        <p className="auth-field-hint is-ok" id={`${id}-notice`} role="status">
          {notice}
        </p>
      ) : null}
      {samePhone && devCode ? (
        <p className="auth-field-hint" id={`${id}-dev`}>
          本地开发模式：本次验证码为 <strong>{devCode}</strong>（生产环境不会显示）。
        </p>
      ) : null}
    </div>
  );
}

/** 供表单在提交前校验验证码格式，统一复用同一份规则。 */
export function validateCodeInput(value: string): string | null {
  return smsCodeError(value);
}
