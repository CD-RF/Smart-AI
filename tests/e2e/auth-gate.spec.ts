import { expect, test } from "@playwright/test";

test.describe("未登录访问首页", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("跳转到登录页并携带返回地址", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/login\?next=%2F$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("登录或创建账号");
    await expect(page.getByRole("tab", { name: "验证码登录" })).toHaveAttribute("aria-selected", "true");
  });

  test("直接访问注册页仍可打开且可切回登录", async ({ page }) => {
    await page.goto("/register?next=%2F");
    await expect(page.getByRole("heading", { name: "注册新账号" })).toBeVisible();
    await page.getByRole("tab", { name: "验证码登录" }).click();
    await expect(page.getByRole("heading", { name: "手机验证码登录" })).toBeVisible();
  });
});

test("已登录用户访问首页直接进入，不再跳到登录页", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:3107\/$/);
  await expect(page.getByRole("heading", { name: /把事情说清楚/ })).toBeVisible();
  await expect(page.locator(".user-menu-trigger").first()).toBeVisible();
  await expect(page.locator(".user-menu-trigger").first()).toContainText("端到端测试用户");
});

test("已登录用户打开登录页会直接回到首页", async ({ page }) => {
  await page.goto("/login");
  await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:3107\/$/);
  await expect(page.getByRole("heading", { name: /把事情说清楚/ })).toBeVisible();
});
