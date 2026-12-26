"use client";

import { useEffect, useState } from "react";

/**
 * 倒计时（秒）：既用于「重新获取验证码」，也用于二维码失效时间。
 * 以绝对时间戳为基准，页面切到后台再回来也不会走慢。
 */
export function useCountdown(untilMs: number | null): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!untilMs) return;
    setNow(Date.now());
    let timer = 0;
    const tick = () => {
      const current = Date.now();
      setNow(current);
      if (current >= untilMs) window.clearInterval(timer);
    };
    if (Date.now() >= untilMs) return;
    timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [untilMs]);

  if (!untilMs) return 0;
  return Math.max(0, Math.ceil((untilMs - now) / 1000));
}
