import type { DemoTask } from "@/lib/demo-data";
import type { Guidance } from "@/lib/ai/guidance";

export function confirmationItems(guidance?: Guidance | null) {
  const specific = (guidance?.riskNotes ?? []).map(note => note.trim().slice(0, 160)).filter(Boolean);
  return [...new Set([...specific.slice(0, 2),
    "我会核对适用地区、办理时间和资格条件，以主管部门或学校的正式通知为准。",
    "这份清单仅用于自查。系统不会替我提交申请或支付费用。",
  ])];
}

/** 只展示关键词匹配，不因文件中出现名称就判断该材料已经备齐。 */
export function materialMatches(label: string, texts: string[]) {
  const words = label.replace(/（[^）]*）/g, "").split(/[或、与及，/]/).map(w => w.replace(/本人|原件|复印件|近期|材料要求/g, "").trim()).filter(w => w.length >= 2);
  return texts.some(text => words.some(word => text.replace(/\s/g, "").includes(word)));
}

export function prepareCall(task: DemoTask, missing: string[]) {
  const award = /奖学金/.test(task.message);
  const school = task.guidance?.web.school?.school;
  const service = award ? (/校(?:级|内)?奖学金/.test(task.message) ? "校级奖学金评审" : "奖学金评审") : task.title.replace(/办理咨询|咨询/g, "");
  const period = task.message.match(/20\d{2}\s*[-—至]\s*20\d{2}/)?.[0];
  const time = period ? `${period} 学年` : task.year ? `${task.year} 年` : "";
  const focus = award ? "请问评审通知在哪里查看，学院推荐和公示异议分别截止到什么时候？"
    : task.serviceType === "medical_insurance" ? (/报销/.test(task.message) ? "请问我的费用能否直接结算？如果需要手工报销，要到哪里交材料？" : "请问应在哪个渠道确认参保状态、缴费年度和办理时间？")
      : task.serviceType === "elderly_disability_service" ? "请问受理条件是什么，能否由家属代办或预约上门？" : "请问在哪里查申请条件、提交入口与截止时间？";
  return [`您好，我想咨询${school ?? ""}${time}${service}。`, focus,
    missing.length ? `还有这些材料没核对：${missing.join("、")}。请问哪些需要原件，哪些可以替代？` : "请问还有哪些容易遗漏的材料？",
  ].join("\n");
}
