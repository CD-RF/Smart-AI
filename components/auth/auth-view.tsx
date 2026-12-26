"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Sparkles } from "lucide-react";
import type { AuthUser } from "@/lib/auth/client";
import { AgreementDialog, type AgreementKind } from "./agreement-dialog";
import { CodeLoginForm } from "./code-login-form";
import { PasswordLoginForm } from "./password-login-form";
import { RegisterForm } from "./register-form";
import { Spinner, type AuthSuccessInfo } from "./auth-ui";

export type AuthMode = "code" | "password" | "register";

const TABS: Array<{ mode: AuthMode; label: string }> = [
  { mode: "code", label: "验证码登录" },
  { mode: "password", label: "密码登录" },
  { mode: "register", label: "注册账号" },
];

type Props = {
  initialMode: AuthMode;
  next: string;
};

export function AuthView({ initialMode, next }: Props) {
  const router = useRouter();
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [phone, setPhone] = useState("");
  const [account, setAccount] = useState("");
  const [loginNotice, setLoginNotice] = useState<string | null>(null);
  const [agreement, setAgreement] = useState<AgreementKind | null>(null);
  const [success, setSuccess] = useState<AuthSuccessInfo | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const redirectTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (redirectTimer.current) window.clearTimeout(redirectTimer.current);
    };
  }, []);

  const handleAuthenticated = useCallback(
    (_user: AuthUser, info: AuthSuccessInfo) => {
      setSuccess(info);
      if (redirectTimer.current) window.clearTimeout(redirectTimer.current);
      redirectTimer.current = window.setTimeout(() => {
        router.replace(next);
        router.refresh();
      }, 700);
    },
    [next, router],
  );

  function changeMode(target: AuthMode) {
    setMode(target);
    if (target !== "password") setLoginNotice(null);
  }

  /** 注册成功后切到密码登录，并把用户名作为账号自动填入。 */
  function handleRegistered(username: string) {
    setAccount(username);
    setLoginNotice("注册成功，请使用账号和密码登录。");
    setMode("password");
  }

  function onTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const offset = event.key === "ArrowRight" ? 1 : -1;
    const targetIndex = (index + offset + TABS.length) % TABS.length;
    changeMode(TABS[targetIndex].mode);
    tabRefs.current[targetIndex]?.focus();
  }

  return (
    <div className="auth-shell">
      <a className="skip-link" href="#main">
        跳到主要内容
      </a>
      <header className="topbar">
        <Link className="brand" href="/" aria-label="Smart AI 明白办首页">
          <span className="brand-mark">
            <Sparkles size={19} aria-hidden="true" />
          </span>
          <span className="brand-name">
            Smart AI<span className="brand-caption">明白办 · 公共服务助手</span>
          </span>
        </Link>
      </header>

      <main className="auth-main" id="main">
        <section className="auth-hero" aria-labelledby="auth-title">
          <span className="eyebrow">
            <span className="eyebrow-dot" />
            账号中心
          </span>
          <h1 id="auth-title">登录或创建账号，继续把事情办明白。</h1>
        </section>

        <div className="auth-grid is-single">
          <section className="auth-card" aria-label="登录与注册">
            {success ? (
              <div className="auth-success" role="status" aria-live="polite">
                <span className="auth-success-icon">
                  <CheckCircle2 size={30} aria-hidden="true" />
                </span>
                <h2>{success.title}</h2>
                <p>
                  <Spinner />
                  {success.message}
                </p>
              </div>
            ) : (
              <>
                <div className="auth-tabs" role="tablist" aria-label="登录或注册方式">
                  {TABS.map((tab, index) => (
                    <button
                      key={tab.mode}
                      ref={(element) => {
                        tabRefs.current[index] = element;
                      }}
                      type="button"
                      role="tab"
                      id={`auth-tab-${tab.mode}`}
                      className="auth-tab"
                      aria-selected={mode === tab.mode}
                      aria-controls={`auth-panel-${tab.mode}`}
                      tabIndex={mode === tab.mode ? 0 : -1}
                      onClick={() => changeMode(tab.mode)}
                      onKeyDown={(event) => onTabKeyDown(event, index)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <div
                  className="auth-panel"
                  role="tabpanel"
                  id={`auth-panel-${mode}`}
                  aria-labelledby={`auth-tab-${mode}`}
                >
                  {mode === "code" ? (
                    <CodeLoginForm
                      phone={phone}
                      onPhoneChange={setPhone}
                      onSwitchToPassword={() => changeMode("password")}
                      onAuthenticated={handleAuthenticated}
                      onOpenAgreement={setAgreement}
                    />
                  ) : null}
                  {mode === "password" ? (
                    <PasswordLoginForm
                      account={account}
                      onAccountChange={(value) => {
                        setAccount(value);
                        if (loginNotice) setLoginNotice(null);
                      }}
                      onSwitchToCode={() => changeMode("code")}
                      onAuthenticated={handleAuthenticated}
                      notice={loginNotice}
                    />
                  ) : null}
                  {mode === "register" ? (
                    <RegisterForm
                      phone={phone}
                      onPhoneChange={setPhone}
                      onSwitchToLogin={() => changeMode("code")}
                      onRegistered={handleRegistered}
                      onOpenAgreement={setAgreement}
                    />
                  ) : null}
                </div>
              </>
            )}
          </section>
        </div>

        <footer className="footer">
          <span>Smart AI · 明白办</span>
        </footer>
      </main>

      {agreement ? <AgreementDialog kind={agreement} onClose={() => setAgreement(null)} /> : null}
    </div>
  );
}
