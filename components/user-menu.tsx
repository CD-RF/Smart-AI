"use client";

/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, LogOut } from "lucide-react";
import { getAuth, postAuth, type AuthUser } from "@/lib/auth/client";

type MenuState = { status: "loading" } | { status: "guest" } | { status: "authed"; user: AuthUser };

/**
 * 页头账号入口：未登录显示「登录 / 注册」，已登录显示头像与退出菜单。
 * 登录态以服务端 Cookie 会话为准；服务端已确认身份时传入 initialUser，省去首屏请求与骨架闪烁。
 * 退出时同时撤销服务端会话并清 Cookie，随后回到登录页（首页等页面已要求登录后才能访问）。
 */
export function UserMenu({ initialUser }: { initialUser?: AuthUser | null } = {}) {
  const router = useRouter();
  const hasInitialUser = initialUser !== undefined;
  const [state, setState] = useState<MenuState>(() => {
    if (!hasInitialUser) return { status: "loading" };
    return initialUser ? { status: "authed", user: initialUser } : { status: "guest" };
  });
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [menuError, setMenuError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (hasInitialUser) return;
    let cancelled = false;
    const controller = new AbortController();
    getAuth<{ user: AuthUser | null }>("/api/auth/me", { signal: controller.signal })
      .then((result) => {
        if (cancelled) return;
        setState(result.user ? { status: "authed", user: result.user } : { status: "guest" });
      })
      .catch(() => {
        if (!cancelled) setState({ status: "guest" });
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [hasInitialUser]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  async function handleLogout() {
    if (leaving) return;
    setLeaving(true);
    setMenuError(null);
    try {
      await postAuth("/api/auth/logout", {});
      try {
        for (const key of Object.keys(sessionStorage)) if (key.startsWith("smart-ai:")) sessionStorage.removeItem(key);
      } catch { /* 浏览器可能禁用了存储 */ }
      setOpen(false);
      setState({ status: "guest" });
      router.replace("/login");
      router.refresh();
    } catch (error) {
      setMenuError(error instanceof Error ? error.message : "退出失败，请稍后重试。");
    } finally {
      setLeaving(false);
    }
  }

  if (state.status === "loading") {
    return <span className="user-menu-loading" aria-hidden="true" />;
  }

  if (state.status === "guest") {
    return (
      <div className="header-auth-links">
        <Link className="header-login-link" href="/login">
          登录
        </Link>
        <Link className="header-register-link" href="/register">
          注册
        </Link>
      </div>
    );
  }

  const { user } = state;
  const initial = Array.from(user.nickname.trim())[0] ?? "友";

  return (
    <div className="user-menu" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="user-menu-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="user-avatar" aria-hidden="true">
          {user.avatarUrl ? <img src={user.avatarUrl} alt="" referrerPolicy="no-referrer" /> : initial}
        </span>
        <span className="user-menu-name">{user.nickname}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open ? (
        <div className="user-menu-pop" role="menu" aria-label="账号菜单">
          <div className="user-menu-info">
            <strong>{user.nickname}</strong>
            <span>{user.phoneMasked ? `手机号 ${user.phoneMasked}` : "微信账号登录"}</span>
          </div>
          {menuError ? (
            <p className="user-menu-error" role="alert">
              {menuError}
            </p>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className="user-menu-item is-danger"
            onClick={handleLogout}
            disabled={leaving}
          >
            <LogOut size={16} aria-hidden="true" />
            {leaving ? "正在退出…" : "退出登录"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
