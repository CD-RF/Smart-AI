"use client";

import type { InputHTMLAttributes, ReactNode } from "react";
import { AlertCircle, CheckCircle2, Info, Loader2 } from "lucide-react";

export type AuthSuccessInfo = { title: string; message: string };

export function AuthAlert({ tone, message }: { tone: "error" | "success" | "info"; message: string }) {
  const Icon = tone === "error" ? AlertCircle : tone === "success" ? CheckCircle2 : Info;
  return (
    <div
      className={`auth-banner auth-banner-${tone}`}
      role={tone === "error" ? "alert" : "status"}
      aria-live={tone === "error" ? "assertive" : "polite"}
    >
      <Icon size={17} aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

export function FieldError({ id, message }: { id: string; message?: string | null }) {
  if (!message) return null;
  return (
    <p className="auth-field-error" id={id} role="alert">
      <AlertCircle size={14} aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}

export function Spinner() {
  return <Loader2 className="spin" size={17} aria-hidden="true" />;
}

type TextFieldProps = {
  id: string;
  label: string;
  icon?: ReactNode;
  error?: string | null;
  hint?: ReactNode;
  trailing?: ReactNode;
  optional?: boolean;
  inputProps: InputHTMLAttributes<HTMLInputElement>;
};

/** 带图标、行内错误与提示的输入项；错误通过 aria-describedby 与输入框关联。 */
export function TextField({ id, label, icon, error, hint, trailing, optional, inputProps }: TextFieldProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="auth-field">
      <label className="auth-label" htmlFor={id}>
        <span>{label}</span>
        {optional ? <small>选填</small> : null}
      </label>
      <div className={`auth-control${error ? " is-invalid" : ""}`}>
        {icon ? (
          <span className="auth-control-icon" aria-hidden="true">
            {icon}
          </span>
        ) : null}
        <input {...inputProps} id={id} aria-invalid={error ? true : undefined} aria-describedby={describedBy} />
        {trailing}
      </div>
      <FieldError id={`${id}-error`} message={error} />
      {hint ? (
        <p className="auth-field-hint" id={hintId}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}
