import { expect, test, type Page } from "@playwright/test";

async function openWorkspaceWith(page: Page, message: string) {
  await page.goto("/");
  await page.getByLabel("描述您想办理的事情").fill(message);
  await page.getByRole("button", { name: "开始梳理" }).click();
  await expect(page.getByLabel("描述办理需求")).toHaveValue(message);
  await page.getByRole("button", { name: "识别事项" }).click();
  // 识别后留在同一个办理工作台，不再展示单独的校方通知查询区域。
  await expect(page).toHaveURL(/\/task\/demo_/);
  await expect(page.getByRole("heading", { name: "先把情况说明白" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "校方通知与学校信息" })).toHaveCount(0);
}

test("识别学校后留在工作台并继续办理", async ({ page }) => {
  const taskRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/tasks") taskRequests.push(request.url());
  });
  await openWorkspaceWith(page, "广州商学院 2026-2027 学年助学金");
  expect(taskRequests).toHaveLength(1);
  await expect(page.getByLabel("所在省、市、区")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "从头到尾的办理顺序" })).toBeVisible();
});

test("普通部署不提供本机验收入口", async ({ request }) => {
  const response = await request.get("/preview");
  expect(await response.text()).not.toContain("明白办本机验收");
});

test("学生资助示例贴合事项，不写真实校名，识别后留在原工作台", async ({ page }) => {
  await page.goto("/task/new?scenario=student");
  const input = page.getByLabel("描述办理需求");
  await expect(input).toHaveAttribute("placeholder", "例如：某某大学 2026-2027 学年助学金。");

  await page.goto("/task/new?scenario=student&sample=1");
  await expect(page.getByLabel("描述办理需求")).toHaveValue("我想查 2026-2027 学年国家助学金怎么申请。");
  await page.getByRole("button", { name: "识别事项" }).click();
  await expect(page).toHaveURL(/\/task\/demo_/);
  await expect(page.getByRole("heading", { name: "先把情况说明白" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "校方通知与学校信息" })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("广州商学院");
  await expect(page.locator("body")).not.toContainText("中国石油大学");
});
