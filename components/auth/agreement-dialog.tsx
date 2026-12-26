"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";

export type AgreementKind = "terms" | "privacy";

const CONTENT: Record<AgreementKind, { title: string; sections: Array<{ heading: string; paragraphs: string[] }> }> = {
  terms: {
    title: "用户服务协议",
    sections: [
      {
        heading: "一、服务说明",
        paragraphs: [
          "Smart AI 明白办为用户提供公共服务办理流程的整理、材料核对与办理指引。政策解释、资格认定与最终办理结果以主管部门和官方渠道答复为准。",
        ],
      },
      {
        heading: "二、账号注册与使用",
        paragraphs: [
          "您可以使用手机号注册账号，也可以通过短信验证码或微信扫码登录；未注册的手机号验证通过后会自动创建账号。",
          "请妥善保管账号、密码与短信验证码，不要转借他人，也不要向任何人透露验证码。",
        ],
      },
      {
        heading: "三、使用规范",
        paragraphs: [
          "不得利用本服务发布违法信息、批量注册账号、恶意请求短信验证码，或以任何方式干扰服务正常运行。",
        ],
      },
      {
        heading: "四、账号安全",
        paragraphs: [
          "连续多次输入错误密码会临时锁定密码登录，您仍可使用验证码登录；发现账号异常时请及时退出并修改密码。",
        ],
      },
      {
        heading: "五、协议更新",
        paragraphs: ["功能调整时我们会同步更新本说明，更新后继续使用即表示您接受调整后的内容。"],
      },
    ],
  },
  privacy: {
    title: "隐私政策",
    sections: [
      {
        heading: "我们收集哪些信息",
        paragraphs: [
          "注册与登录时收集手机号；您可自愿填写昵称；使用微信扫码登录时，从微信开放平台获取 openid、昵称与头像。",
          "为保障账号安全，我们会记录登录时的 IP 地址与浏览器标识，用于识别异常登录与限制恶意请求。",
        ],
      },
      {
        heading: "信息如何使用",
        paragraphs: ["上述信息仅用于创建账号、登录验证、发送短信验证码、识别异常登录与改进服务，不会出售给第三方或用于营销。"],
      },
      {
        heading: "信息如何保存",
        paragraphs: [
          "密码使用 scrypt 加随机盐哈希后保存，不保存明文；短信验证码只保存摘要，5 分钟内有效，验证成功或失效后立即作废。",
          "登录状态通过 HttpOnly Cookie 维持，会话到期或退出登录后失效。",
        ],
      },
      {
        heading: "第三方服务",
        paragraphs: [
          "短信验证码由所选的短信服务商发送；微信扫码登录由微信开放平台完成授权。我们仅在完成对应功能所必需的范围内使用这些服务。",
        ],
      },
      {
        heading: "您的权利",
        paragraphs: ["您可以随时退出登录结束当前会话；如需更正或注销账号信息，可通过项目公开的联系方式提出申请。"],
      },
    ],
  },
};

export function AgreementDialog({ kind, onClose }: { kind: AgreementKind; onClose: () => void }) {
  const content = CONTENT[kind];
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previous?.focus?.();
    };
  }, []);

  return (
    <div
      className="auth-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-agreement-title">
        <div className="auth-modal-head">
          <h2 id="auth-agreement-title">{content.title}</h2>
          <button ref={closeRef} type="button" className="icon-button" onClick={onClose} aria-label="关闭">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="auth-modal-body">
          {content.sections.map((section) => (
            <section key={section.heading}>
              <h3>{section.heading}</h3>
              {section.paragraphs.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </section>
          ))}
          <p className="auth-modal-updated">本说明为功能层面的简要告知，具体权利义务以平台正式发布的协议文本为准。</p>
        </div>
      </div>
    </div>
  );
}
