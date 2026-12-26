import { z } from "zod";
import { schoolPolicies, readCampusSources } from "@/lib/ai/school-policies";
import { fail, ok, parseArgs, type SkillDefinition } from "./types";

/**
 * school_policy_search 把“查学校官网”纳入 Agent 工具清单。
 * 搜索结果只作为公开线索，不能绕过本地政策白名单直接成为结论。
 */
export const schoolPolicySearchSkill: SkillDefinition = {
  name: "school_policy_search",
  description:
    "根据已识别的学校、事项和学年搜索该校官网的制度或通知。只返回可打开的官方线索，不能把搜索结果直接当成政策结论。",
  tier: "web",
  timeoutMs: 8500,
  parameters: z.object({
    school: z.string().trim().min(2).max(100),
    topic: z.string().trim().min(2).max(80).optional(),
    year: z.string().regex(/^20\d{2}$/).optional(),
  }),
  jsonSchema: {
    type: "object",
    properties: {
      school: { type: "string", description: "学校全称，例如：广州大学" },
      topic: { type: "string", description: "事项主题，例如：校级奖学金、学生医保、无障碍服务" },
      year: { type: "string", description: "四位年份" },
    },
    required: ["school"],
  },
  async execute(context, raw) {
    if (!context.webAllowed) return fail("WEB_DISABLED", "本次未启用联网检索。", false);
    const parsed = parseArgs(schoolPolicySearchSkill.parameters, raw);
    if (!parsed.ok) return fail("INVALID_ARGUMENT", parsed.message, true);
    const args = parsed.value as { school: string; topic?: string; year?: string };
    const message = context.schoolQuery ?? `${args.school} ${args.topic ?? ""}`;
    const result = await schoolPolicies({
      message,
      serviceType: context.serviceType,
      year: context.year ?? args.year,
      taskId: context.taskId,
    });
    if (!result) return fail("SCHOOL_NOT_RECOGNIZED", "没有在高校名录中识别到这所学校。", false);
    return ok(await readCampusSources(result, message, context.serviceType), {
      source: result.results.length ? "web" : "web_empty",
      citeIds: [],
    });
  },
};
