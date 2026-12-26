"use client";

import { useEffect, useState } from "react";
import { Eye, EyeOff, Lock, Smartphone, UserRound } from "lucide-react";
import { ApiError, postAuth } from "@/lib/auth/client";
import {
  USERNAME_MAX_LENGTH,
  newPasswordError,
  normalizePhone,
  passwordScore,
  phoneError,
  smsCodeError,
  usernameError,
} from "@/lib/auth/validation";
import type { AgreementKind } from "./agreement-dialog";
import { AuthAlert, FieldError, Spinner, TextField } from "./auth-ui";
import { SmsCodeInput } from "./sms-code-input";

type Props = {
  phone: string;
  onPhoneChange: (value: string) => void;
  onSwitchToLogin: () => void;
  onRegistered: (username: string) => void;
  onOpenAgreement: (kind: AgreementKind) => void;
};

type FieldName = "phone" | "code" | "password" | "confirmPassword" | "username" | "agree";
type FieldErrors = Partial<Record<FieldName, string>>;
type PhoneCheck =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "ok"; message: string }
  | { status: "error"; message: string; block: boolean };
type UsernameCheck =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "ok" }
  | { status: "error"; message: string; block: boolean };

const STRENGTH_LABEL = ["", "弱", "中", "强"] as const;

export function RegisterForm({ phone, onPhoneChange, onSwitchToLogin, onRegistered, onOpenAgreement }: Props) {
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [username, setUsername] = useState("");
  const [agree, setAgree] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [phoneCheck, setPhoneCheck] = useState<PhoneCheck>({ status: "idle" });
  const [usernameCheck, setUsernameCheck] = useState<UsernameCheck>({ status: "idle" });
  const score = passwordScore(password);

  // 手机号输入完整后自动核验：号段/真实号码检测 + 数据库中是否已注册（防抖，避免每敲一位都请求）。
  useEffect(() => {
    if (phoneError(phone)) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setPhoneCheck({ status: "checking" });
      try {
        const result = await postAuth<{
          phoneMasked: string;
          registered: boolean;
          existence: "carrier_active" | "sms_verification_required";
        }>("/api/auth/phone/check", { phone: normalizePhone(phone), purpose: "register" }, { signal: controller.signal });
        if (result.registered) {
          setPhoneCheck({ status: "error", message: "该手机号已注册，请直接登录。", block: true });
          return;
        }
        setPhoneCheck({
          status: "ok",
          message:
            result.existence === "carrier_active"
              ? "手机号核验通过：已确认在网可用，可继续注册。"
              : "手机号核验通过：获取并输入短信验证码后即可确认号码真实可用。",
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (error instanceof ApiError) {
          const block = error.field === "phone" || error.code === "phone_not_exist";
          setPhoneCheck({ status: "error", message: error.message, block });
        } else {
          setPhoneCheck({ status: "idle" });
        }
      }
    }, 450);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [phone]);

  // 用户名（登录账号）输入有效后自动防抖查重，避免重名。
  useEffect(() => {
    if (usernameError(username)) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setUsernameCheck({ status: "checking" });
      try {
        const result = await postAuth<{ username: string; available: boolean }>(
          "/api/auth/username/check",
          { username: username.trim() },
          { signal: controller.signal },
        );
        if (result.available) {
          setUsernameCheck({ status: "ok" });
        } else {
          setUsernameCheck({ status: "error", message: "该用户名已被使用，请换一个。", block: true });
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (error instanceof ApiError) {
          const block = error.field === "username";
          setUsernameCheck({ status: "error", message: error.message, block });
        } else {
          setUsernameCheck({ status: "idle" });
        }
      }
    }, 450);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [username]);

  const phoneCheckError = phoneCheck.status === "error" && phoneCheck.block ? phoneCheck.message : null;
  const phoneHint =
    phoneCheck.status === "checking"
      ? "正在核验手机号是否已注册及是否真实可用…"
      : phoneCheck.status === "ok"
        ? phoneCheck.message
        : phoneCheck.status === "error" && !phoneCheck.block
          ? phoneCheck.message
          : null;
  const usernameCheckError = usernameCheck.status === "error" && usernameCheck.block ? usernameCheck.message : null;
  const usernameHint =
    usernameCheck.status === "checking"
      ? "正在检查用户名是否已被使用…"
      : usernameCheck.status === "ok"
        ? "用户名可用。"
        : usernameCheck.status === "error" && !usernameCheck.block
          ? usernameCheck.message
          : null;

  function setFieldError(field: FieldName, message?: string) {
    setErrors((prev) => ({ ...prev, [field]: message }));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const nextErrors: FieldErrors = {};
    const phoneMsg = phoneError(phone) ?? phoneCheckError;
    if (phoneMsg) nextErrors.phone = phoneMsg;
    const codeMsg = smsCodeError(code);
    if (codeMsg) nextErrors.code = codeMsg;
    const passwordMsg = newPasswordError(password);
    if (passwordMsg) nextErrors.password = passwordMsg;
    if (!confirmPassword) nextErrors.confirmPassword = "请再次输入密码";
    else if (confirmPassword !== password) nextErrors.confirmPassword = "两次输入的密码不一致";
    const usernameMsg = usernameError(username) ?? usernameCheckError;
    if (usernameMsg) nextErrors.username = usernameMsg;
    if (!agree) nextErrors.agree = "请先阅读并勾选同意《用户服务协议》和《隐私政策》";
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;

    setBanner(null);
    setSubmitting(true);
    try {
      await postAuth<{ user: unknown }>("/api/auth/register", {
        phone: normalizePhone(phone),
        username: username.trim(),
        code: code.trim(),
        password,
        confirmPassword,
        agree,
      });
      // 注册成功不自动登录：交由父组件切到密码登录并回填用户名（账号）。
      onRegistered(username.trim());
    } catch (error) {
      if (error instanceof ApiError) {
        const field = error.field as FieldName | undefined;
        if (field && ["phone", "username", "code", "password", "confirmPassword", "agree"].includes(field)) {
          setFieldError(field, error.message);
        } else {
          setBanner(error.message);
        }
      } else {
        setBanner("注册没有成功，请稍后重试。");
      }
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-panel-inner">
      <div className="auth-panel-head">
        <h2>注册新账号</h2>
        <p>填写手机号、用户名和密码完成注册，注册成功后可使用用户名登录。</p>
      </div>
      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        {banner ? <AuthAlert tone="error" message={banner} /> : null}
        <TextField
          id="register-phone"
          label="手机号"
          icon={<Smartphone size={17} />}
          error={errors.phone ?? phoneCheckError}
          hint={
            phoneHint ? (
              <span className={phoneCheck.status === "ok" ? "auth-hint-ok" : undefined}>{phoneHint}</span>
            ) : undefined
          }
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
              setPhoneCheck({ status: "idle" });
              if (errors.phone) setFieldError("phone", undefined);
            },
            onBlur: () => {
              if (phone.trim()) setFieldError("phone", phoneError(phone) ?? undefined);
            },
          }}
        />
        <SmsCodeInput
          id="register-code"
          phone={phone}
          purpose="register"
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
        <TextField
          id="register-password"
          label="设置密码"
          icon={<Lock size={17} />}
          error={errors.password}
          inputProps={{
            name: "new-password",
            type: showPassword ? "text" : "password",
            autoComplete: "new-password",
            maxLength: 64,
            placeholder: "8-32 位，需同时包含字母和数字",
            value: password,
            onChange: (event) => {
              setPassword(event.target.value);
              if (errors.password) setFieldError("password", undefined);
              if (errors.confirmPassword && confirmPassword === event.target.value) setFieldError("confirmPassword", undefined);
            },
            onBlur: () => {
              if (password) setFieldError("password", newPasswordError(password) ?? undefined);
            },
          }}
          hint={
            <>
              {password ? (
                <span className="auth-password-meter" data-score={score} aria-hidden="true">
                  <span className="auth-password-bars">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="auth-password-label">{STRENGTH_LABEL[score]}</span>
                </span>
              ) : null}
              <span>8-32 位，需同时包含字母和数字，不能包含空格。</span>
            </>
          }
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
        <TextField
          id="register-confirm"
          label="确认密码"
          icon={<Lock size={17} />}
          error={errors.confirmPassword}
          inputProps={{
            name: "confirm-password",
            type: showConfirm ? "text" : "password",
            autoComplete: "new-password",
            maxLength: 64,
            placeholder: "请再次输入密码",
            value: confirmPassword,
            onChange: (event) => {
              setConfirmPassword(event.target.value);
              if (errors.confirmPassword) setFieldError("confirmPassword", undefined);
            },
            onBlur: () => {
              if (confirmPassword && confirmPassword !== password) {
                setFieldError("confirmPassword", "两次输入的密码不一致");
              }
            },
          }}
          trailing={
            <button
              type="button"
              className="auth-eye"
              onClick={() => setShowConfirm((visible) => !visible)}
              aria-label={showConfirm ? "隐藏确认密码" : "显示确认密码"}
              aria-pressed={showConfirm}
              title={showConfirm ? "隐藏确认密码" : "显示确认密码"}
            >
              {showConfirm ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
            </button>
          }
        />
        <TextField
          id="register-username"
          label="用户名"
          icon={<UserRound size={17} />}
          error={errors.username ?? usernameCheckError}
          hint={
            usernameHint ? (
              <span className={usernameCheck.status === "ok" ? "auth-hint-ok" : undefined}>{usernameHint}</span>
            ) : undefined
          }
          inputProps={{
            name: "username",
            type: "text",
            autoComplete: "username",
            maxLength: USERNAME_MAX_LENGTH,
            placeholder: "请输入用户名（将作为登录账号）",
            value: username,
            onChange: (event) => {
              setUsername(event.target.value.replace(/\s+/g, ""));
              setUsernameCheck({ status: "idle" });
              if (errors.username) setFieldError("username", undefined);
            },
            onBlur: () => {
              if (username.trim()) setFieldError("username", usernameError(username) ?? undefined);
            },
          }}
        />
        <div className="auth-field">
          <div className="auth-check">
            <input
              id="register-agree"
              type="checkbox"
              checked={agree}
              onChange={(event) => {
                setAgree(event.target.checked);
                if (errors.agree) setFieldError("agree", undefined);
              }}
              aria-invalid={errors.agree ? true : undefined}
              aria-describedby={errors.agree ? "register-agree-error" : undefined}
            />
            <span>
              <label htmlFor="register-agree">我已阅读并同意</label>
              <button type="button" className="auth-inline-link" onClick={() => onOpenAgreement("terms")}>
                《用户服务协议》
              </button>
              和
              <button type="button" className="auth-inline-link" onClick={() => onOpenAgreement("privacy")}>
                《隐私政策》
              </button>
            </span>
          </div>
          <FieldError id="register-agree-error" message={errors.agree} />
        </div>
        <button type="submit" className="primary-button auth-submit" disabled={submitting}>
          {submitting ? (
            <>
              <Spinner />
              注册中…
            </>
          ) : (
            "注册账号"
          )}
        </button>
        <p className="auth-field-hint">
          已有账号？
          <button type="button" className="auth-inline-link" onClick={onSwitchToLogin}>
            去登录
          </button>
        </p>
      </form>
    </div>
  );
}
