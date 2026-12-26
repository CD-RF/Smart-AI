import { afterEach, describe, expect, it, vi } from "vitest";
import { authConfig, mysqlConfig } from "../../lib/auth/config";
import { hashPassword, verifyPassword } from "../../lib/auth/password";
import {
  accountError,
  defaultNickname,
  maskPhone,
  newPasswordError,
  nicknameError,
  normalizePhone,
  passwordError,
  passwordScore,
  phoneError,
  safeNextPath,
  smsCodeError,
  usernameError,
} from "../../lib/auth/validation";
import { SmsSendError, sendVerificationSms } from "../../lib/auth/sms";
import { detectPhoneExistence } from "../../lib/auth/phone-detect";
import { buildWechatAuthorizeUrl, resolveWechatRedirectUri } from "../../lib/auth/wechat";

const touchedKeys = [
  "PHONE_DETECT_PROVIDER",
  "ALIYUN_PHONE_DETECT_ENDPOINT",
  "SMS_PROVIDER",
  "ALIYUN_SMS_ACCESS_KEY_ID",
  "ALIYUN_SMS_ACCESS_KEY_SECRET",
  "ALIYUN_SMS_SIGN_NAME",
  "ALIYUN_SMS_TEMPLATE_CODE",
  "ALIYUN_SMS_TEMPLATE_PARAM",
  "ALIYUN_SMS_MINUTES_PARAM",
  "ALIYUN_SMS_REGION_ID",
  "ALIYUN_SMS_ENDPOINT",
  "ALIYUN_DYPNS_ENDPOINT",
  "SMS_CODE_TTL_SECONDS",
  "MYSQL_DATABASE",
  "WECHAT_OPEN_APP_ID",
  "WECHAT_OPEN_APP_SECRET",
  "WECHAT_OPEN_REDIRECT_URI",
  "APP_ORIGIN",
];
const originalEnv = new Map(touchedKeys.map((key) => [key, process.env[key]]));

afterEach(() => {
  vi.unstubAllGlobals();
  for (const [key, value] of originalEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("auth validation", () => {
  it("normalizes mainland phone numbers", () => {
    expect(normalizePhone("138 0013 8000")).toBe("13800138000");
    expect(normalizePhone("+8613800138000")).toBe("13800138000");
    expect(normalizePhone("8613800138000")).toBe("13800138000");
    expect(phoneError("13800138000")).toBeNull();
    expect(phoneError("12800138000")).toContain("11 位手机号");
    expect(phoneError("")).toContain("请输入手机号");
    expect(phoneError("19900000001")).toBeNull();
    expect(phoneError("15412345678")).toContain("号段");
    expect(phoneError("19412345678")).toContain("号段");
  });

  it("masks phone numbers for display", () => {
    expect(maskPhone("13800138000")).toBe("138****8000");
    expect(defaultNickname("13800138000")).toBe("用户8000");
  });

  it("checks sms code format", () => {
    expect(smsCodeError("123456")).toBeNull();
    expect(smsCodeError("12345")).toContain("6 位数字");
    expect(smsCodeError("12a456")).toContain("6 位数字");
  });

  it("enforces password rules and reports strength", () => {
    expect(passwordError("abc12345")).toBeNull();
    expect(passwordError("short1")).toContain("8-32");
    expect(passwordError("abcdefgh")).toContain("字母和数字");
    expect(passwordError("12345678")).toContain("字母和数字");
    expect(passwordError("abc 12345")).toContain("空格");
    expect(newPasswordError("")).toBe("请设置登录密码");
    expect(passwordScore("")).toBe(0);
    expect(passwordScore("abc12345")).toBeGreaterThanOrEqual(1);
    expect(passwordScore("Abcdef12!@")).toBe(3);
    expect(passwordScore("Abcdef12")).toBe(2);
  });

  it("validates optional nicknames", () => {
    expect(nicknameError("")).toBeNull();
    expect(nicknameError("王阿姨")).toBeNull();
    expect(nicknameError("一".repeat(21))).toContain("20 个字");
    expect(nicknameError("换\n行")).not.toBeNull();
  });

  it("requires a valid username for registration and an account for password login", () => {
    expect(usernameError("")).toBe("请输入用户名");
    expect(usernameError("a")).toContain("2-20");
    expect(usernameError("一".repeat(21))).toContain("2-20");
    expect(usernameError("小明_01")).toBeNull();
    expect(usernameError("bad!name")).toContain("只能包含");
    expect(usernameError("小 明")).toContain("空格");
    expect(accountError("")).toBe("请输入账号");
    expect(accountError("小明_01")).toBeNull();
    expect(accountError("13800138000")).toBeNull();
  });

  it("blocks open redirects after login", () => {
    expect(safeNextPath("/task/new?scenario=medical")).toBe("/task/new?scenario=medical");
    expect(safeNextPath("https://evil.example")).toBe("/");
    expect(safeNextPath("//evil.example")).toBe("/");
    expect(safeNextPath("/\\evil.example")).toBe("/");
    expect(safeNextPath("/login?next=/x")).toBe("/");
    expect(safeNextPath("/api/auth/logout")).toBe("/");
    expect(safeNextPath(undefined)).toBe("/");
  });
});

describe("auth password hashing", () => {
  it("hashes with random salt and verifies", async () => {
    const first = await hashPassword("Abc12345");
    const second = await hashPassword("Abc12345");
    expect(first).toMatch(/^scrypt\$16384\$8\$1\$/);
    expect(first).not.toBe(second);
    await expect(verifyPassword("Abc12345", first)).resolves.toBe(true);
    await expect(verifyPassword("Abc12346", first)).resolves.toBe(false);
  });

  it("rejects malformed hashes without throwing", async () => {
    await expect(verifyPassword("Abc12345", null)).resolves.toBe(false);
    await expect(verifyPassword("Abc12345", "plain-text")).resolves.toBe(false);
    await expect(verifyPassword("Abc12345", "scrypt$16384$8$1$bad$bad")).resolves.toBe(false);
  });
});

describe("auth configuration", () => {
  it("falls back to console sms outside production and never enables it in production", () => {
    for (const key of touchedKeys) delete process.env[key];
    expect(authConfig().sms.provider).toBe("console");

    process.env.SMS_PROVIDER = "aliyun";
    expect(authConfig().sms.provider).toBeNull();

    process.env.SMS_PROVIDER = "console";
    const env = process.env as Record<string, string | undefined>;
    const originalNodeEnv = env.NODE_ENV;
    env.NODE_ENV = "production";
    try {
      expect(authConfig().sms.provider).toBeNull();
    } finally {
      if (originalNodeEnv === undefined) delete env.NODE_ENV;
      else env.NODE_ENV = originalNodeEnv;
    }
  });

  it("enables aliyun sms once credentials are complete", () => {
    for (const key of touchedKeys) delete process.env[key];
    process.env.ALIYUN_SMS_ACCESS_KEY_ID = "id";
    process.env.ALIYUN_SMS_ACCESS_KEY_SECRET = "secret";
    process.env.ALIYUN_SMS_SIGN_NAME = "明白办";
    process.env.ALIYUN_SMS_TEMPLATE_CODE = "SMS_001";
    expect(authConfig().sms.provider).toBe("aliyun");
  });

  it("auto-selects number-auth sms (dypns) for numeric templates and honours explicit provider", () => {
    for (const key of touchedKeys) delete process.env[key];
    process.env.ALIYUN_SMS_ACCESS_KEY_ID = "id";
    process.env.ALIYUN_SMS_ACCESS_KEY_SECRET = "secret";
    process.env.ALIYUN_SMS_SIGN_NAME = "恒创联众";
    process.env.ALIYUN_SMS_TEMPLATE_CODE = "100001";
    expect(authConfig().sms.provider).toBe("aliyun_dypns");

    process.env.SMS_PROVIDER = "aliyun";
    expect(authConfig().sms.provider).toBe("aliyun");

    process.env.SMS_PROVIDER = "aliyun_dypns";
    process.env.ALIYUN_SMS_TEMPLATE_CODE = "SMS_001";
    expect(authConfig().sms.provider).toBe("aliyun_dypns");

    process.env.SMS_PROVIDER = "aliyun_dypns";
    delete process.env.ALIYUN_SMS_TEMPLATE_CODE;
    expect(authConfig().sms.provider).toBeNull();
  });

  it("sends verification code through aliyun dypns with signed request", async () => {
    for (const key of touchedKeys) delete process.env[key];
    process.env.SMS_PROVIDER = "aliyun_dypns";
    process.env.ALIYUN_SMS_ACCESS_KEY_ID = "test-key-id";
    process.env.ALIYUN_SMS_ACCESS_KEY_SECRET = "test-key-secret";
    process.env.ALIYUN_SMS_SIGN_NAME = "恒创联众";
    process.env.ALIYUN_SMS_TEMPLATE_CODE = "100001";
    process.env.SMS_CODE_TTL_SECONDS = "300";

    let capturedUrl = "";
    let capturedBody = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        capturedUrl = String(input);
        capturedBody = String(init?.body ?? "");
        return new Response(
          JSON.stringify({ Code: "OK", Message: "成功", Model: { BizId: "biz-123", SmsRequestId: "sms-req-1" }, RequestId: "req-1" }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );

    const delivery = await sendVerificationSms("13800138000", "612345");
    expect(delivery).toEqual({ provider: "aliyun_dypns", messageId: "biz-123" });
    expect(capturedUrl).toBe("https://dypnsapi.aliyuncs.com");
    const params = new URLSearchParams(capturedBody);
    expect(params.get("Action")).toBe("SendSmsVerifyCode");
    expect(params.get("Version")).toBe("2017-05-25");
    expect(params.get("PhoneNumber")).toBe("13800138000");
    expect(params.get("SignName")).toBe("恒创联众");
    expect(params.get("TemplateCode")).toBe("100001");
    expect(JSON.parse(params.get("TemplateParam") ?? "{}")).toEqual({ code: "612345", min: "5" });
    expect(params.get("Signature")).toBeTruthy();
    expect(params.get("SignatureMethod")).toBe("HMAC-SHA1");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ Code: "isv.SMS_TEMPLATE_ILLEGAL", Message: "模板不合法" }), { status: 200 }),
      ),
    );
    await expect(sendVerificationSms("13800138000", "612345")).rejects.toMatchObject({
      name: "SmsSendError",
      provider: "aliyun_dypns",
      detail: "isv.SMS_TEMPLATE_ILLEGAL: 模板不合法",
    } satisfies Partial<SmsSendError>);
  });

  it("detects phone existence only when aliyun detection is enabled", async () => {
    for (const key of touchedKeys) delete process.env[key];
    await expect(detectPhoneExistence("19900000001")).resolves.toBe("unknown");

    process.env.PHONE_DETECT_PROVIDER = "aliyun";
    process.env.ALIYUN_SMS_ACCESS_KEY_ID = "test-key-id";
    process.env.ALIYUN_SMS_ACCESS_KEY_SECRET = "test-key-secret";
    process.env.ALIYUN_PHONE_DETECT_ENDPOINT = "https://detect.example.test/";
    expect(authConfig().phoneDetect.provider).toBe("aliyun");

    const respond = (items: Array<{ BizCode?: string; SubCode?: string }>) =>
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        expect(String(input)).toBe("https://detect.example.test/");
        const params = new URLSearchParams(String(init?.body ?? ""));
        expect(params.get("Action")).toBe("MobileDetect");
        expect(params.get("Mobiles")).toBe("19900000001");
        expect(params.get("Signature")).toBeTruthy();
        return new Response(JSON.stringify({ Code: "200", ResultObject: { Items: items } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      });

    vi.stubGlobal("fetch", respond([{ BizCode: "1", SubCode: "101" }]));
    await expect(detectPhoneExistence("19900000001")).resolves.toBe("active");

    vi.stubGlobal("fetch", respond([{ BizCode: "2", SubCode: "102" }]));
    await expect(detectPhoneExistence("19900000001")).resolves.toBe("empty");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ Code: "isv.INVALID", Message: "fail" }), { status: 200 })),
    );
    await expect(detectPhoneExistence("19900000001")).resolves.toBe("unknown");
  });

  it("rejects unsafe database names", () => {
    process.env.MYSQL_DATABASE = "smart_ai; DROP TABLE x";
    expect(() => mysqlConfig()).toThrow();
    process.env.MYSQL_DATABASE = "smart_ai";
    expect(mysqlConfig().database).toBe("smart_ai");
  });

  it("builds wechat authorize url only when configured", () => {
    delete process.env.WECHAT_OPEN_APP_ID;
    delete process.env.WECHAT_OPEN_APP_SECRET;
    delete process.env.WECHAT_OPEN_REDIRECT_URI;
    delete process.env.APP_ORIGIN;
    expect(buildWechatAuthorizeUrl("abc", "https://example.com/cb")).toBeNull();

    process.env.WECHAT_OPEN_APP_ID = "wx123";
    process.env.WECHAT_OPEN_APP_SECRET = "secret";
    const url = buildWechatAuthorizeUrl("abc123", "https://example.com/api/auth/wechat/callback");
    expect(url).toContain("https://open.weixin.qq.com/connect/qrconnect?");
    expect(url).toContain("appid=wx123");
    expect(url).toContain("scope=snsapi_login");
    expect(url).toContain("state=abc123");
    expect(url?.endsWith("#wechat_redirect")).toBe(true);

    process.env.APP_ORIGIN = "https://greensmartai.com/";
    expect(resolveWechatRedirectUri(new Request("http://localhost/api"))).toBe(
      "https://greensmartai.com/api/auth/wechat/callback",
    );
    process.env.WECHAT_OPEN_REDIRECT_URI = "https://greensmartai.com/custom/cb";
    expect(resolveWechatRedirectUri(new Request("http://localhost/api"))).toBe("https://greensmartai.com/custom/cb");
  });
});
