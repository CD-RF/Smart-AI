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
  await expect(page.getByLabel("办理年份")).toHaveCount(0);
  await page.getByRole("button", { name: "继续梳理" }).click();
  await expect(page.locator(".evidence-title").first()).toContainText(/医保|医疗保险/);
  await expect(page.locator(".ai-workflow-card")).toContainText("检索与核验记录");
  await expect(page.locator(".ai-workflow-card")).toContainText("混合检索政策");
  await page.reload();
  await expect(page.locator(".evidence-title").first()).toContainText(/医保|医疗保险/);
  await page.getByRole("button", { name: "重新检查任务" }).click();
  await expect(page.locator(".guidance-panel")).toBeVisible();

  // 材料上传后会生成结构化解析报告（文本文件直接读取文字，不涉及图片识别）
  await page.getByRole("button", { name: "上传材料解析" }).click();
  await page.getByLabel("选择文档或图片", {exact: true}).setInputFiles({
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


test("奖学金逐题确认：合并已知信息、修改、保存本人材料勾选", async ({ page }) => {
  await page.goto("/task/new?scenario=student&sample=review");
  await page.getByRole("button", { name: "识别事项" }).click();
  await expect(page).toHaveURL(/\/task\/demo_/);
  await expect(page.getByText("从头到尾的办理顺序")).toHaveCount(0);
  await page.getByLabel("您想了解哪所学校的规定？").fill("广州大学，我是本科生");
  await page.getByRole("button", { name: "确定", exact: true }).click();
  await expect(page.getByLabel("补充说明（选填）")).toBeVisible();
  await page.getByRole("button", {name: "上一题"}).click();
  await page.getByLabel("您想了解哪所学校的规定？").fill("广州大学");
  await page.getByRole("button", { name: "确定", exact: true }).click();
  await page.getByRole("button", { name: "本专科生" }).click();
  await page.getByRole("button", { name: "老师或辅导员" }).click();
  await page.getByRole("button", { name: "生成办理方案" }).click();
  await expect(page.getByText("向学生说明要求并核对材料").first()).toBeVisible();
  await expect(page.locator(".guidance-understanding")).toContainText("通用评审流程");
  await expect(page.getByLabel("所在省、市、区")).toHaveCount(0);
  await page.locator(".action-brief input").first().check();
  await page.reload();
  await expect(page.locator(".action-brief input").first()).toBeChecked();
  await page.locator(".call-brief summary").click();
  await expect(page.locator(".call-brief")).toContainText("奖学金评审");
  await expect(page.locator(".call-brief")).not.toContainText("老师或辅导员");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.getByRole("button", { name: "重新确认" }).click();
  await expect(page.getByText("从头到尾的办理顺序")).toHaveCount(0);
});


test("养老服务：高龄津贴按年龄补充，未确认不生成告知书", async ({ page }) => {
  await page.goto("/task/new?scenario=elderly");
  await page.getByLabel("描述办理需求").fill("在上海，老人能否申请高龄津贴？");
  await page.getByRole("button", { name: "识别事项" }).click();
  await expect(page).toHaveURL(/\/task\/demo_/);
  await expect(page.getByText("办理前自查", {exact:true})).toHaveCount(0);
  await page.getByLabel("申请人现在多少周岁？").fill("82岁");
  await page.getByRole("button", { name: "确定",exact:true }).click();
  await page.getByRole("button", { name: "跳过补充" }).click();
  await expect(page.locator(".action-brief")).toContainText("居住");
  await expect(page.getByRole("button", {name:"确认并生成告知书"})).toBeDisabled();
});


test("视频只上传用户选定的图片，未授权时仅本站解析", async ({ page }) => {
  await page.goto("/task/new");
  await page.getByRole("button", { name: "上传材料或图片" }).click();
  await page.locator(".video-frame summary").click();
  const ready = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 640; canvas.height = 300;
    const context = canvas.getContext("2d")!;
    const stream = canvas.captureStream(10);
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
    const parts: Blob[] = [];
    recorder.ondataavailable = e => parts.push(e.data);
    const stopped = new Promise<void>(resolve => { recorder.onstop = () => resolve(); });
    recorder.start();
    for (let i=0; i < 8; i++) {
      context.fillStyle = "white"; context.fillRect(0,0,640,300);
      context.fillStyle = "black"; context.font = "36px sans-serif";
      context.fillText("2026 年度 医保缴费 " + i, 25, 100);
      await new Promise(resolve => setTimeout(resolve, 70));
    }
    recorder.stop(); await stopped;
    stream.getTracks().forEach(track => track.stop());
    const transfer = new DataTransfer();
    transfer.items.add(new File(parts, "本地演示.webm", {type:"video/webm"}));
    const input = document.querySelector<HTMLInputElement>(".video-frame input")!;
    const size = transfer.files[0].size;
    input.files = transfer.files; input.dispatchEvent(new Event("change", {bubbles:true}));
    return size;
  });
  expect(ready).toBeGreaterThan(0);
  await page.getByRole("button",{name:"截取当前画面"}).click({timeout:8000});
  await expect(page.locator(".vision-opt input")).not.toBeChecked();
  // 浏览器可能不向 Playwright 暴露 multipart 的文件字节。仅记录表单字段和类型，仍让真实请求到达解析器。
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = function (input, init) {
      if (String(input).endsWith("/api/documents/parse") && init?.body instanceof FormData) {
        const fields = [...init.body.entries()].map(([key, value]) => [key, typeof value === "string" ? value : value.type]);
        document.documentElement.dataset.uploadFields = JSON.stringify(fields);
      }
      return original.call(window, input, init);
    };
  });
  const sent = page.waitForResponse(res => res.url().endsWith("/api/documents/parse"));
  await page.getByRole("button", {name:"开始上传"}).click();
  const response = await sent;
  const fields = await page.locator("html").getAttribute("data-upload-fields");
  expect(JSON.parse(fields ?? "[]")).toEqual([["file", "image/jpeg"], ["localOnly", "true"]]);
  expect(response.ok()).toBe(true);
  expect(await response.json()).toMatchObject({ mimeType: "image/jpeg", ocrUsed: true, extraction: null });
  await expect(page.getByRole("dialog")).toHaveCount(0, {timeout:20000});
});


test("流中断提示可恢复，同一回答只发送一次", async ({ page }) => {
  let submits = 0;
  await page.route("**/api/chat**", route => {
    submits++;
    return route.fulfill({status:200,contentType:"text/event-stream",body:'data: {"type":"stage","stage":"retrieve","label":"正在检索"}\n\n'});
  });
  await page.goto("/task/new?scenario=student&sample=review");
  await page.getByRole("button", { name: "识别事项" }).click();
  await expect(page.getByText(/连接中断/)).toBeVisible();
  expect(submits).toBe(1);
  await expect(page).toHaveURL(/\/task\/demo_/);
  await page.unroute("**/api/chat**");
  await page.getByRole("button", { name: "重新检查任务" }).click();
  await expect(page.getByLabel("您想了解哪所学校的规定？")).toBeVisible();
});

test("首页、办事页在窄屏和大字号下可以正常阅读", async ({page}) => {
  await page.goto("/onboarding");
  await page.getByRole("button", { name: "175%" }).click();
  await page.getByRole("checkbox", { name: "高对比度" }).check();
  for (const width of [390, 820, 1440]) {
    await page.setViewportSize({width, height:900});
    for (const route of ["/", "/task/new?scenario=student&sample=review"]) {
      await page.goto(route);
      await expect(page.locator("html")).toHaveAttribute("data-font-scale", "175");
      expect(await page.evaluate(()=>document.documentElement.scrollWidth), `${width} ${route}`).toBeLessThanOrEqual(width+1);
    }
  }
});
