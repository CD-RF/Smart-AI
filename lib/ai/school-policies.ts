import { searchWeb, type WebResult } from "@/lib/ai/web-search";
import { currentAcademicYear, identifySchool } from "@/lib/student-aid/lookup";
import { campusDomains, matchesSchoolHost } from "@/lib/student-aid/domains.mjs";
import { fetchOfficialPage, pickSnippets, webVerifyEnabled } from "@/lib/skills/web-verify";
import { inspectPrompt } from "@/lib/security/prompt-guard";

export type SchoolLinks = { school: string; results: WebResult[]; note: string; provider?: string | null; period?: string };

export async function schoolPolicies(input: {message: string; serviceType: string; year?: string; taskId?: string}): Promise<SchoolLinks | undefined> {
  if (!webVerifyEnabled()) return;
  const school = identifySchool(input.message)?.name;
  if (!school) return;
  const domain = campusDomains.get(school);
  const topic = input.serviceType === "medical_insurance" ? /医保|医疗保险/
    : input.serviceType === "elderly_disability_service" ? /残疾|残障|无障碍|适老|养老|高龄|护理补贴/
    : /奖学金|助学金|助学贷款|学费减免|绿色通道|勤工助学|学生资助/;
  const keyword = (input.serviceType === "student_aid" && /生源地贷款/.test(input.message) ? "助学贷款" : input.message.match(topic)?.[0]) ?? (input.serviceType === "student_aid" ? "学生资助" : input.serviceType === "medical_insurance" ? "医保" : "残障服务");
  const campusAward = input.serviceType === "student_aid" && /校(?:级|内)?奖学金/.test(input.message);
  const year = input.year || (input.serviceType === "student_aid" ? currentAcademicYear()
    : new Intl.DateTimeFormat("en", { timeZone: "Asia/Shanghai", year: "numeric" }).format(new Date()));
  const period = input.message.match(/20\d\d\s*[-－—–至/]\s*20\d\d/)?.[0].replace(/\D+/, "-") ?? year;
  // 只发送名录校名、时间和预设主题，不发送个人原话或材料。
  const query = `site:${domain ?? "edu.cn"} ${school} ${period} ${campusAward ? "校级奖学金" : keyword} ${campusAward ? "评选办法" : "管理办法 通知"}`;
  const match = (item: WebResult) => {
    try {
      if (!matchesSchoolHost(item.url, school, identifySchool(item.title)?.name === school)) return false;
      if (inspectPrompt(item.title).suspicious) return false;
      if (campusAward && /国家|励志|政府/.test(item.title)) return false;
      if (/研究生|硕士|博士/.test(item.title) && !/研究生|硕士|博士/.test(input.message) && !/本科|专科/.test(item.title)) return false;
      if (/研究生|硕士|博士/.test(input.message) && /本科|专科/.test(item.title) && !/研究生/.test(item.title)) return false;
      const text = `${item.title} ${item.snippet}`;
      if (!topic.test(text) || !/办法|条例|规定|通知|细则|指南|实施|申请|评选|参保/.test(item.title) || /名单|公示/.test(item.title)) return false;
      if (input.serviceType === "student_aid" && keyword !== "学生资助" && !text.includes(keyword)) return false;
      const dates = item.title.match(/20\d{2}/g);
      if (!dates) return /办法|条例|规定|细则/.test(item.title);
      return dates.join("-") === period;
    } catch { return false; }
  };
  let outcome = await searchWeb(query, { taskId: input.taskId });
  let hits = outcome.results.filter(match);
  // 本学年公告未命中时，只补充不限定学年的制度文件，不借用往年通知。
  if (!hits.length && !outcome.limited && !outcome.failed && campusAward) {
    outcome = await searchWeb(`site:${domain ?? "edu.cn"} ${school} 优秀学生奖学金 管理办法`, { taskId: input.taskId });
    hits = outcome.results.filter(match);
  }
  const results = [...new Map(hits.map(item => [item.url, item])).values()].slice(0, 3).map(item => ({ ...item, snippet: "" }));
  let note = "暂未检索到匹配的校方文件，请向学校核实。";
  if (outcome.limited || outcome.failed) note = outcome.note ?? "校方文件检索暂不可用。";
  if (results.length) {
    note = results.some(item => item.title.includes(period.slice(0, 4)))
      ? "仅为检索线索，请打开原文核对发布单位、适用对象和学年。"
      : `未找到${period}对应通知。以下为相关制度线索，请核实是否仍然适用。`;
  }
  return { school, results, note, provider: outcome.provider, period };
}

/** 只有已明确绑定校名与域名、学年与项目一致的网页正文才摘录；目录外域名仍只显示链接。 */
export async function readCampusSources(links: SchoolLinks, message: string, serviceType: string): Promise<SchoolLinks> {
  if (!webVerifyEnabled() || !campusDomains.has(links.school)) return links;
  const focus = serviceType === "medical_insurance" ? /医保|医疗保险/ : serviceType === "elderly_disability_service"
    ? /无障碍|残障|残疾|适老|养老|护理/ : /奖学金/.test(message) ? /奖学金/ : /助学金|贷款|资助|减免|绿色通道/;
  const results = await Promise.all(links.results.map(async (item, index) => {
    if (index >= 2 || /\.pdf(?:$|[?#])/i.test(item.url)) return item;
    const page = await fetchOfficialPage(item.url, 2800, url => matchesSchoolHost(url, links.school));
    if (!page || !focus.test(page.title) || /名单|公示/.test(page.title) || inspectPrompt(page.text).suspicious) return item;
    if (/校(?:级|内)?奖学金/.test(message) && /国家|励志|政府/.test(page.title)) return item;
    const dates = page.title.match(/20\d{2}/g);
    if (dates ? dates.join("-") !== links.period : !/办法|条例|规定|细则/.test(page.title)) return item;
    const phrases = ["申请", "评审", "推荐", "材料", "学院", "审核", "提交", "办理", "参保", "缴费", "医保", "服务", "无障碍", "资助", "奖学金", "助学金"];
    const snippet = pickSnippets(page.text, phrases, 3).find(sentence => !/名单|身份证|电话|手机号|学号|\d{8,}/.test(sentence));
    return snippet ? { ...item, title: page.title, snippet: inspectPrompt(snippet).safeText } : item;
  }));
  return { ...links, results };
}
