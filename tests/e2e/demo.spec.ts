import { expect, test } from "@playwright/test";

test("首页到指南、材料解析与刷新恢复", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  await page.getByLabel("描述您想办理的事情").fill("帮父亲咨询居民医保缴费，联系电话13800138000");
  await page.getByRole("button", { name: "开始梳理" }).click();
  await expect(page.getByLabel("描述办理需求")).toHaveValue(/138\*\*\*\*8000/);
  await page.getByRole("button", { name: "识别事项" }).click();
  await expect(page).toHaveURL(/\/task\/demo_/);
  await page.getByLabel("所在省、市、区").fill("演示地区");
  await page.getByLabel("办理年份").fill("2026");
  await page.getByRole("button", { name: "继续梳理" }).click();
  await expect(page.locator(".evidence-title").first()).toContainText(/医保|医疗保险/);
  await page.reload();
  await expect(page.locator(".evidence-title").first()).toContainText(/医保|医疗保险/);
  await page.getByRole("button", { name: "重新检查任务" }).click();
  await expect(page.locator(".guidance-panel")).toBeVisible();

  // 材料上传后会生成结构化解析报告（文本文件直接读取文字，不涉及图片识别）
  await page.getByRole("button", { name: "上传材料解析" }).click();
  await page.locator('.upload-dialog input[type="file"]').setInputFiles({
    name: "材料清单.txt", mimeType: "text/plain", buffer: Buffer.from("身份证 户口簿 社保卡 缴费凭证 2026年度 医保局"),
  });
  await expect(page.locator(".upload-list li")).toHaveCount(1);
  await page.getByRole("button", { name: "开始上传" }).click();
  await expect(page.locator(".material-report")).toContainText("材料解析报告");
  await page.locator(".material-report-details > summary").click();
  await expect(page.locator(".material-report .check-hit").first()).toBeVisible();
  // 办理前自查：逐条勾选后才能生成《办理前自查告知书》
  const confirmBoxes = page.locator(".confirm-list input[type='checkbox']");
  const confirmCount = await confirmBoxes.count();
  expect(confirmCount).toBeGreaterThan(0);
  for (let index = 0; index < confirmCount; index += 1) await confirmBoxes.nth(index).check();
  await page.getByRole("button", { name: "确认并生成告知书" }).click();
  await expect(page.getByRole("button", { name: "告知书已生成" })).toBeDisabled();
  const taskUrl = page.url();
  await page.getByRole("link", { name: "查看并打印告知书" }).click();
  await expect(page.getByRole("heading", { name: "一、我已确认的事项" })).toBeVisible();
  await page.goto(taskUrl);
  await expect(page.getByRole("button", { name: "告知书已生成" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("缺地区时前端拦截，不发起检索", async ({ page }) => {
  await page.goto("/task/new");
  await page.getByLabel("描述办理需求").fill("居民医保缴费");
  await page.getByRole("button", { name: "识别事项" }).click();
  // 故意不填地区：系统只能追问，不能凭猜测去检索
  await page.getByRole("button", { name: "继续梳理" }).click();
  await expect(page.getByRole("status").last()).toContainText("请填写办理地区");
  await expect(page.locator(".evidence-title")).toHaveCount(0);
});

test("未知事项先追问具体事项", async ({ page }) => {
  await page.goto("/task/new");
  await page.getByLabel("描述办理需求").fill("我想咨询一件事情");
  await page.getByRole("button", { name: "识别事项" }).click();
  await page.getByLabel("请描述具体办理事项").fill("是居民医保缴费");
  await page.getByRole("button", { name: "继续梳理" }).click();
  await expect(page.getByLabel("所在省、市、区")).toBeVisible();
});

test("三个演示场景直达工作台并带入对应描述", async ({ page }) => {
  await page.goto("/demo");
  const cases = [
    { title: "居民医保缴费咨询", expected: /居民医保/ },
    { title: "高校学生资助申请", expected: /助学金/ },
    { title: "老年服务材料办理", expected: /老人/ },
  ];
  for (const scenario of cases) {
    await page.goto("/demo");
    await page.getByRole("link", { name: new RegExp(scenario.title) }).click();
    await expect(page).toHaveURL(/\/task\/new\?scenario=/);
    await expect(page.getByLabel("描述办理需求")).toHaveValue(scenario.expected);
  }
});

test("网络失败保留输入并允许重试", async ({ page }) => {
  await page.goto("/task/new");
  await page.getByLabel("描述办理需求").fill("居民医保缴费");
  await page.route("**/api/tasks", route => route.abort("failed"));
  await page.getByRole("button", { name: "识别事项" }).click();
  await expect(page.getByRole("status")).toContainText("网络连接失败");
  await expect(page.getByLabel("描述办理需求")).toHaveValue("居民医保缴费");
  await page.unroute("**/api/tasks");
  await page.getByRole("button", { name: "识别事项" }).click();
  await expect(page).toHaveURL(/\/task\/demo_/);
});

test("大字体、高对比度刷新保留并可用键盘切换", async ({ page }) => {
  await page.goto("/onboarding");
  await page.getByRole("button", { name: "175%" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("checkbox", { name: "高对比度" }).check();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-font-scale", "175");
  await expect(page.locator("html")).toHaveAttribute("data-contrast", "high");
  await page.getByRole("button", { name: "100%" }).click();
  await expect(page.getByRole("button", { name: "100%" })).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test("任务页面和变更 API 隔离不同会话", async ({ page, browser, request }) => {
  const created = await request.post("/api/tasks", { data: { message: "居民医保缴费" } });
  const { id } = await created.json();
  const outsider = await browser.newContext();
  const denied = await outsider.request.post("http://127.0.0.1:3107/api/chat", {
    data: { taskId: id, region: "演示地区", year: "2026" },
  });
  expect(denied.status()).toBe(404);
  const confirmed = await outsider.request.post("http://127.0.0.1:3107/api/confirmations", {
    data: { taskId: id, acknowledged: true },
  });
  expect(confirmed.status()).toBe(404);
  await page.goto(`/task/${id}`);
  await expect(page.getByRole("heading", { name: "这次咨询已经失效" })).toBeVisible();
  await outsider.close();
});

test("无效 JSON 和非法文件元数据返回可控错误", async ({ request }) => {
  expect((await request.post("/api/tasks", { data: "{", headers: { "Content-Type": "application/json" } })).status()).toBe(400);
  expect((await request.post("/api/documents", { data: { mimeType: "text/html", size: 1024 } })).status()).toBe(400);
  expect((await request.post("/api/documents", { data: { mimeType: "image/png", size: 10485761 } })).status()).toBe(400);
  const health = await request.get("/api/health");
  expect(health.status()).toBe(200);
  const healthBody = await health.json();
  expect(healthBody.storage).toBe("sqlite");
  expect(healthBody.ocrEnabled).toBe(true);
  expect(healthBody.policyCount).toBeGreaterThanOrEqual(30);
});
