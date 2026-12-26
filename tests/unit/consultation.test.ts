import { afterEach, expect, it, vi } from "vitest";
import { createDemoTask } from "@/lib/demo-data";
import { runChatFlow } from "@/lib/chat-flow";
import { inferServiceType, resolveContext } from "@/lib/consultation";
import { offlineGuidance } from "@/lib/ai/guidance";
import * as web from "@/lib/ai/web-search";
import { schoolPolicies } from "@/lib/ai/school-policies";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it.each([
  ["广州大学2026-2027学年校奖学金", "广州市", []],
  ["我是广州大学学生，医保缴费怎么办", "广州市", []],
  ["广州大学校园无障碍服务申请", "广州市", []],
  ["广州大学学生，想申请生源地贷款", undefined, ["所在省、市、区"]],
  ["广州大学学生，户籍在深圳市，办生源地贷款", "深圳市", []],
  ["广州市番禺区申请高龄津贴", "广州市番禺区", []],
  ["北京市海淀区居民医保补缴", "北京市海淀区", ["办理年份"]],
  ["2025年居民医保补缴", undefined, ["所在省、市、区"]],
  ["助学金怎么申请", undefined, []],
])("按实际办理地与时间判断缺项：%s", (message, region, missingFields) => {
  expect(resolveContext(inferServiceType(message), message)).toMatchObject({ region, missingFields });
});

it("只追问影响路径的事项，老师和学生的指引不同", () => {
  const guide = (message: string) => offlineGuidance({ message, serviceType: inferServiceType(message), evidence: [] });
  const teacher = guide("我是广州大学的老师，如何通知学生申请校奖学金");
  expect(teacher.questions).toEqual([]);
  expect(teacher.steps.some(s => s.title.includes("向学生说明"))).toBe(true);
  const student = guide("我是广州大学学生，申请校奖学金");
  expect(student.questions).toEqual([]);
  expect(JSON.stringify(student.steps)).not.toContain("困难认定");
  expect(guide("我是学生，想申请助学金").questions).toHaveLength(1);
  expect(guide("已完成困难认定，想申请助学金").questions).toEqual([]);
  expect(guide("我在上海给父亲办居民医保缴费").questions).toEqual([]);
  expect(guide("广州残障学生申请护理补贴，已有二级证").questions).toEqual([]);
  expect(guide("广州残障学生申请护理补贴").questions).toHaveLength(1);
});

it("跨轮补充学校和项目后直接给出指引，不把问题本身当成事实", async () => {
  vi.stubEnv("WEB_SEARCH_DISABLED", "true");
  const task = createDemoTask({ message: "我想咨询学生资助" }, "owner");
  const run = async (answers?: { question: string; answer: string }[]) => {
    const result = await runChatFlow({ body: { taskId: task.id, answers }, owner: "owner" });
    if (!result.ok) throw new Error(result.message);
    return result.task;
  };
  const first = await run();
  expect(first.guidance?.questions).toHaveLength(1);
  const next = await run([{ question: "是否办理生源地贷款？", answer: "广州大学2026-2027学年校奖学金" }]);
  expect(next).toMatchObject({ region: "广州市", year: "2026", missingFields: [], guidance: { questions: [] } });
  expect((await run()).guidance?.questions).toEqual([]);
});

it.each([
  ["student_aid", "校奖学金"], ["medical_insurance", "医保"], ["elderly_disability_service", "无障碍"],
])("%s 只发送必要检索词，排除其他域名、往年通知和无关项目", async (serviceType, topic) => {
  const row = (title: string, host = "xsc.gzhu.edu.cn") => ({ title, url: `https://${host}/notice`, snippet: "" });
  const search = vi.spyOn(web, "searchWeb").mockResolvedValue({ used: true, provider: "test", note: null, results: [
    row(`2026-2027学年${topic}通知`), row(`2025-2026学年${topic}通知`),
    row(`${topic}管理办法`, "gzhu.edu.cn.example.org"), row("研究生国家奖学金管理办法"),
  ] });
  const links = await schoolPolicies({ message: `我是张三，广州大学2026-2027学年${topic}，手机号13800138000`, serviceType });
  expect(search.mock.calls[0][0]).not.toMatch(/张三|13800138000/);
  expect(links?.results).toEqual([row(`2026-2027学年${topic}通知`)]);
});

it("更新查询学校和学年后同步切换办理地、校方信息和指引", async () => {
  vi.stubEnv("WEB_SEARCH_DISABLED", "true");
  const task = createDemoTask({ message: "广州商学院2026-2027学年助学金" }, "owner");
  const result = await runChatFlow({ owner: "owner", body: {
    taskId: task.id, aidScope: { school: "清华大学", academicYear: "2025-2026" },
  } });
  if (!result.ok) throw new Error(result.message);
  expect(result.task).toMatchObject({ region: "北京市", year: "2025", missingFields: [] });
  expect(result.task.guidance?.understanding).toContain("清华大学");
  expect(result.task.guidance?.understanding).not.toContain("广州商学院");
});

it("从校内资助切换至生源地贷款时，不把学校所在地用作户籍地", async () => {
  const task = createDemoTask({ message: "广州大学学生资助" }, "owner");
  const result = await runChatFlow({ owner: "owner", body: {
    taskId: task.id, answers: [{ question: "想办什么项目？", answer: "生源地贷款" }],
  } });
  if (!result.ok) throw new Error(result.message);
  expect(result.task.region).toBeUndefined();
  expect(result.task.missingFields).toEqual(["所在省、市、区"]);
});
