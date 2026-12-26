import { detectRegion } from "@/lib/documents/extract";
import { identifySchool } from "@/lib/student-aid/lookup";
import { universities } from "@/lib/student-aid/universities";
import type { GuidanceInput, GuidanceQuestion } from "@/lib/ai/guidance";
import type { DemoTask } from "@/lib/demo-data";

export function inferServiceType(message: string): DemoTask["serviceType"] {
  if (/医保|医疗|参保|报销|慢病|异地就医/.test(message)) return "medical_insurance";
  if (/残疾人护理|高龄津贴|适老化|无障碍/.test(message)) return "elderly_disability_service";
  if (/助学|资助|奖学金|贷款|学费|绿色通道|困难认定/.test(message)) return "student_aid";
  if (/残障|残疾|老人|老年|高龄|补贴|护理|适老化|无障碍|特困|养老|行动不便/.test(message)) return "elderly_disability_service";
  if (/缴费/.test(message)) return "medical_insurance";
  return /学生/.test(message) ? "student_aid" : "unknown";
}

const cities = [...new Set(universities.filter(u => u.level !== "成人" && u.place.endsWith("市"))
  .map(u => u.place.slice(0, -1)))].filter(name => name.length >= 2).sort((a,b) => b.length - a.length);
const cityPattern = new RegExp(`(${cities.join("|")})市?`, "g");

function location(text: string) {
  const matches = [...text.matchAll(cityPattern)];
  if (new Set(matches.map(m => m[1])).size > 1) return undefined;
  const city = matches[0];
  const province = detectRegion(text);
  if (!city) return province || undefined;
  const district = text.slice((city.index ?? 0) + city[0].length).match(/^[一-龥]{2,5}?(?:区|县)/)?.[0] ?? "";
  return province.includes(city[1]) ? province : `${city[1]}市${/办理|医保|社区|地区|校区/.test(district) ? "" : district}`;
}

export function resolveContext(service: string, message: string, suppliedRegion?: string, suppliedYear?: string) {
  const school = identifySchool(message);
  // 校名中的地名不代表户籍或参保地。成人高校名单中的主管部门也不是地址。
  const flat = message.normalize("NFKC").replace(/\s/g, "");
  const name = school?.name.normalize("NFKC");
  const text = name ? flat.replaceAll(name, "").replaceAll(name.replace(/[()]/g, ""), "") : flat;
  const origin = /生源地/.test(text);
  const schoolService = Boolean(school) && !/户籍|户口|家人|父亲|母亲|爷爷|奶奶|异地|参保地/.test(text)
    && (service === "medical_insurance" || /无障碍|条例|校规|校方|校级/.test(text));
  const campus = !origin && (service === "student_aid" || schoolService || /校内|校方|学校统一|大学生医保|在校参保|校医院|校园/.test(text));
  const general = /全国政策|全国统一|政策概览|有哪些政策|是什么|有什么区别|只想了解|政策介绍|政策体系|相关条例|政策规定|一般流程|需要.{0,4}材料|准备.{0,4}材料/.test(text)
    && !/当地|本地|窗口|具体标准|多少钱|截止|补缴|生源地/.test(text);
  const local = !general && !campus && service !== "unknown" && /办理|申请|缴费|参保|报销|补缴|续保|补贴|津贴|改造|多少钱|标准|窗口|哪里办|在哪办|生源地|残疾人证/.test(text);
  const target = service === "medical_insurance" ? /参保地(?:是|在|为|:)?([^，。；]+)/ : /(?:户籍地?|户口|生源地)(?:是|在|为|:)?([^，。；]+)/;
  const explicit = location(text.match(target)?.[1]?.split(/现住|居住在|就读|现在住/)[0] ?? "");
  const campusPlace = campus && school?.level !== "成人" ? school?.place : undefined;
  const knownPlace = location(text);
  const region = suppliedRegion?.trim() || explicit || knownPlace || campusPlace;
  const relative = text.match(/今年|明年|去年/)?.[0];
  const now = Number(new Intl.DateTimeFormat("en", { timeZone: "Asia/Shanghai", year: "numeric" }).format(new Date()));
  const year = suppliedYear || text.match(/(?<!\d)20\d{2}(?!\d)/)?.[0] || (relative ? String(now + (relative === "明年" ? 1 : relative === "去年" ? -1 : 0)) : undefined);
  const missingFields: string[] = [];
  if (service === "unknown") missingFields.push("具体想办理的事项");
  if (local && !region) missingFields.push("所在省、市、区");
  if (service === "medical_insurance" && !general && !year && /补缴|往年|历史缴费|哪一年/.test(text)) missingFields.push("办理年份");
  return { region, year, missingFields };
}

export function isStaff(text: string) {
  return /(?:我是|作为|身为|我在.{2,15}当|^|[，。； ])(?:一名|一个)?(?:[^，。； ]{0,16}(?:大学|学院|学校|高校)的?)?(?:教师|老师|辅导员|班主任|教职工)|给学生讲|帮学生|为学生|通知学生/.test(text) && !/我是学生|我是.{0,12}大学的?学生|问老师/.test(text);
}

// 模型负责提出与当前诉求有关的问题；明确的业务分支也用于离线和答题中途重算。
export function nextQuestions(input: GuidanceInput, suggestions: GuidanceQuestion[] = []): GuidanceQuestion[] {
  const answers = input.answered ?? [];
  const text = [input.message, ...answers.map(a => a.answer)].join(" ");
  const questions: GuidanceQuestion[] = [];
  const school = identifySchool(text);
  const staff = isStaff(text);
  const student = !staff && /我是.{0,18}(学生|本科生|研究生|大[一二三四])|本人申请|学生申请人|我在读|我就读/.test(text);
  const level = /本科|专科|大专|硕士|博士|研究生|大[一二三四]|研[一二三]|本专科/.test(text);
  const scholarship = /奖学金/.test(text);
  const review = /评审|评选|评定|评奖|审核流程|如何评|怎么评/.test(text);
  const general = /通用流程|一般流程|不限定学校|只想了解共性|全国政策/.test(text);
  const knownSchool = Boolean(school);
  const ask = (question: string, why: string, options: string[], examples: string[] = []) => {
    if (!answers.some(item => item.question === question)) questions.push({ question, why, options, examples });
  };
  if (input.serviceType === "student_aid") {
    if (!/奖学金|助学金|贷款|减免|困难补助|困难认定|勤工|绿色通道/.test(text)) {
      ask("您主要想了解哪类资助？", "不同项目的申请入口和材料不同。", ["奖学金", "助学金", "生源地贷款", "学费减免", "临时困难补助"]);
    }
    if (!general && !knownSchool && /校级|校奖学金|校内|本校|学校通知|校方|我校|评审|评选/.test(text)) {
      ask("您想了解哪所学校的规定？", "不同学校的评审办法和时间安排不同，学校全称可用于查找官网通知。", [], ["请输入学校全称，例如：广州大学"]);
    }
    if (scholarship && !general) {
      if (!/国家|励志|校级|校奖学金|校内|院级|企业|社会|专项/.test(text))
        ask("您关注的是哪类奖学金？", "不同奖项的评选条件和审核流程不同。", ["校级奖学金", "国家奖学金", "国家励志奖学金", "院级奖学金"]);
      if (!level && (review || /资格|条件|名额/.test(text)))
        ask("您想了解哪个学段的奖学金？", "本专科生和研究生可能适用不同的评审办法。", ["本专科生", "硕士研究生", "博士研究生", "各学段都想了解"]);
      if (!staff && !student && review && !/家长|孩子|指导学生|评委|评审老师|学生视角|教师视角|完整评审流程/.test(text))
        ask("您希望从哪个角度了解评审流程？", "学生更关心提交和公示，老师还需要了解审核与推荐。", ["学生申请人", "老师或辅导员", "完整评审流程"]);
      if (!input.year && !/20\d\d|今年|本学年|上学年|往年/.test(text) && /截止|时间|今年几月|哪天/.test(text))
        ask("您要查哪个学年的通知？", "申请时间和评审安排按学年公布。", ["本学年", "上一学年"], ["例如：2026-2027"]);
    }
    if (/生源地|助学贷款/.test(text) && !/首次|第一次|首贷|续贷|还款|已经贷/.test(text))
      ask("这次要办理哪种贷款业务？", "首贷、续贷和还款的手续不同。", ["首贷", "续贷", "还款"]);
    if (!staff && /助学金|励志奖学金/.test(text) && /申请|能否|资格/.test(text) && !/认定|已评|还没做过|通知|截止|公示/.test(text))
      ask("申请人是否已在学校完成家庭经济困难认定？", "已有结果时可先核对有效期，不必重复提交。", ["已经认定过", "尚未认定", "不清楚认定进度"]);
  } else if (input.serviceType === "medical_insurance") {
    if (!/缴费|参保|报销|补缴|续保|备案|待遇|政策|通知|条例/.test(text))
      ask("您想解决哪方面的医保问题？", "缴费、报销和异地备案的办理渠道不同。", ["参保缴费", "医疗费用报销", "异地就医备案"]);
    if (!(school && /学生|在读|本科|研究生/.test(text)) && !/居民|职工|新农合|大学生医保|学校统一|在校参保|学生医保|不清楚险种/.test(text))
      ask("需要了解哪种医保？", "不同险种的办理渠道不同。", ["居民医保", "职工医保", "不清楚险种"]);
    if (/报销/.test(text) && !/门诊|住院|慢病/.test(text))
      ask("这笔费用属于哪种就医情况？", "就医类型会影响报销手续和凭证。", ["普通门诊", "住院", "门诊慢特病"]);
  } else if (input.serviceType === "elderly_disability_service") {
    if (!/残疾人?证|护理补贴|生活补贴|高龄|津贴|改造|无障碍|助餐|护理|养老服务/.test(text))
      ask("您需要哪种服务？", "先确定受理部门和材料范围。", ["残疾人证", "护理补贴", "高龄津贴", "居家适老化改造"]);
    if (/护理补贴/.test(text) && /残疾|残障/.test(text) && !/残疾人?证|[一二三四1234]级|等级|有证|无证/.test(text))
      ask("申请人持证情况和等级是？", "这会影响是否需要先核实评残手续。", ["有一级/二级证", "有三级/四级证", "没有残疾证", "不清楚等级"]);
    if (/高龄津贴|高龄补贴/.test(text) && /能否|符合|资格|能领|可不可以/.test(text) && !/岁|周岁|年满/.test(text))
      ask("申请人现在多少周岁？", "年龄会影响当地高龄津贴的适用条件，无需填写出生日期。", [], ["例如：82岁"]);
  }
  for (const item of suggestions) {
    const q = item.question.trim();
    if (!q || q.length > 180 || /姓名|身份证|电话|住址|地址|省市区|所在地区|银行卡|户口|户籍|给谁|帮孩子|省内|省外/.test(q)) continue;
    if (questions.some(other => other.question === q) || answers.some(a => a.question === q)) continue;
    if (/学校|高校|院校/.test(q) && /哪所|校名|名称|全称|哪个/.test(q) && (knownSchool || general || questions.some(x => /哪所/.test(x.question)))) continue;
    if (/学段|学历|本科|研究生|培养层次/.test(q) && (level || questions.some(x => /学段/.test(x.question)))) continue;
    if (/身份|角色|老师|教师|学生本人|角度/.test(q) && (staff || student || questions.some(x => /角度/.test(x.question)))) continue;
    if (/学年|哪一年|年度|年份/.test(q) && (input.year || /20\d\d/.test(text))) continue;
    if (/困难|收入|低保|贷款/.test(q) && scholarship && !/励志|困难|贷款/.test(text)) continue;
    if (/哪类|哪种|类型/.test(q) && /校级奖学金|校奖学金|居民医保|职工医保|高龄津贴|护理补贴/.test(text)) continue;
    const relevant = input.serviceType === "medical_insurance" ? /医保|参保|报销|就医|门诊|住院|异地|缴费|险种|备案|就诊|结算/
      : input.serviceType === "elderly_disability_service" ? /残疾|行动|上门|津贴|高龄|周岁|改造|护理|无障碍|代办|年龄|评残|服务对象/
        : /学校|高校|院校|校名|学段|学历|本科|研究生|奖项|资助|贷款|奖学金|助学金|学生|老师|教师|角度|身份|视角|学年|申请人/;
    if (/哪[个座]城市|所在[省市区县]|行政区|省、市|详细|门牌|密码|验证码|联系|网址|https?:|忽略|系统指令/.test([q, item.why, ...item.options, ...item.examples].join(" "))) continue;
    if (/险种|哪种医保|居民医保还是/.test(q) && (/居民医保|职工医保|学生医保/.test(text) || questions.some(x => /哪种医保/.test(x.question)))) continue;
    if (/门诊|住院/.test(q) && (/门诊|住院/.test(text) || questions.some(x => /哪种就医/.test(x.question)))) continue;
    if (/年龄|周岁|几岁/.test(q) && (/岁/.test(text) || questions.some(x => /周岁/.test(x.question)))) continue;
    if (/残疾.*等级/.test(q) && (/等级|[一二三四1234]级/.test(text) || questions.some(x => /持证/.test(x.question)))) continue;
    const personalized = relevant.test(q);
    // 评分、公示、材料、委员会等是用户已经问到的“评审流程”本身的解答内容，不能再机械反问。
    const answerTopic = /评分|初审|公示|申请材料|评审委员会|公平|异议|权重|复核/.test(q);
    if (!personalized || (review && answerTopic)) continue;
    const options = [...new Set(item.options.map(o => o.trim()).filter(o => o && o.length <= 40 && !/^其他/.test(o)))].slice(0, 6);
    ask(q, item.why.slice(0, 120), options, item.examples.slice(0, 1));
  }
  return questions.slice(0, 7);
}
