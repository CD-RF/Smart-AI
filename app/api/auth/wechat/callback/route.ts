import { AuthError } from "@/lib/auth/errors";
import { clientMeta } from "@/lib/auth/http";
import { completeWechatLogin } from "@/lib/auth/wechat-login";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderPage(input: { ok: boolean; title: string; message: string; hint: string }): string {
  const tone = input.ok ? "#146c5b" : "#a65329";
  const tonePale = input.ok ? "#e3f1eb" : "#fff0e6";
  const mark = input.ok ? "✓" : "!";
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(input.title)} · Smart AI 明白办</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#f6f8f5;color:#182c32;font-family:"PingFang SC","Microsoft YaHei","Noto Sans SC","Segoe UI",system-ui,sans-serif;line-height:1.6}
  .card{width:min(420px,100%);padding:32px 26px 26px;border:1px solid #dce5e2;border-radius:14px;background:#fff;text-align:center;box-shadow:0 12px 32px rgba(24,44,50,.06)}
  .mark{width:64px;height:64px;margin:0 auto 14px;display:grid;place-items:center;border-radius:50%;background:${tonePale};color:${tone};font-size:30px;font-weight:700}
  h1{margin:0;font-size:22px;line-height:1.35}
  .message{margin:10px 0 0;color:#33484e;font-size:15px}
  .hint{margin:8px 0 0;color:#617278;font-size:13px}
  .back{display:inline-flex;align-items:center;justify-content:center;min-height:46px;margin-top:20px;padding:0 22px;border-radius:8px;background:#146c5b;color:#fff;font-size:15px;font-weight:600;text-decoration:none}
</style>
</head>
<body>
<main class="card">
  <div class="mark" aria-hidden="true">${mark}</div>
  <h1>${escapeHtml(input.title)}</h1>
  <p class="message">${escapeHtml(input.message)}</p>
  <p class="hint">${escapeHtml(input.hint)}</p>
  <a class="back" href="/login">返回登录页</a>
</main>
</body>
</html>`;
}

function htmlResponse(html: string, status: number): Response {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** 微信授权回调：校验 state、用 code 换用户资料并标记二维码已确认，等待登录页轮询取走会话。 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const state = searchParams.get("state");
  const code = searchParams.get("code");

  try {
    await completeWechatLogin({ code, state }, clientMeta(request));
    return htmlResponse(
      renderPage({
        ok: true,
        title: "扫码成功，已确认登录",
        message: "请回到刚才的电脑或浏览器页面继续操作。",
        hint: "本页面可以关闭；若电脑端提示二维码过期，刷新二维码后重新扫码即可。",
      }),
      200,
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return htmlResponse(
        renderPage({
          ok: false,
          title: "扫码登录未完成",
          message: error.message,
          hint: "请关闭本页面，回到登录页刷新二维码后重新扫码。",
        }),
        400,
      );
    }
    console.error("[auth] 微信回调处理失败", error);
    return htmlResponse(
      renderPage({
        ok: false,
        title: "扫码登录未完成",
        message: "服务暂时不可用，请稍后重试。",
        hint: "也可以回到登录页使用验证码或密码登录。",
      }),
      500,
    );
  }
}
