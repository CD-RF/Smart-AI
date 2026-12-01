/**
 * 政策库扩容：按「省份 × 事项」检索官方发布，抓正文摘要入库。
 *
 * 用法：
 *   npx tsx scripts/fetch-policies.ts                # 默认跑全部查询
 *   npx tsx scripts/fetch-policies.ts --limit 12     # 只跑前 12 条查询（调试）
 *   npx tsx scripts/fetch-policies.ts --dry          # 只打印，不写库
 *
 * 原则：
 * - 只收官方域名（*.gov.cn 等），商用转载一律丢弃；
 * - 只存「摘要 + 原文链接 + 抓取说明」，不复制全文；
 * - 与已有条目按 sourceUrl 去重，重复运行不会灌水。
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { listPolicies, savePolicy } from "@/lib/store";
import { searchWeb } from "@/lib/ai/web-search";
import { htmlToText, isOfficialUrl } from "@/lib/skills/web-verify";
import { loadLocalEnv } from "./env";

loadLocalEnv();

// 无付费检索 Key 时强制走必应：搜狗对脚本请求常返回验证页，必应可用性更稳定。
if (
  !process.env.TAVILY_API_KEY &&
  !process.env.BOCHA_API_KEY &&
  !process.env.SERPER_API_KEY &&
  !process.env.WEB_SEARCH_PROVIDER
) {
  process.env.WEB_SEARCH_PROVIDER = "bing";
}

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const PROVINCES = [
  "北京市", "天津市", "河北省", "山西省", "内蒙古自治区", "辽宁省", "吉林省", "黑龙江省",
  "上海市", "江苏省", "浙江省", "安徽省", "福建省", "江西省", "山东省", "河南省",
  "湖北省", "湖南省", "广东省", "广西壮族自治区", "海南省", "重庆市", "四川省", "贵州省",
  "云南省", "西藏自治区", "陕西省", "甘肃省", "青海省", "宁夏回族自治区", "新疆维吾尔自治区",
];

const TOPICS = [
  {
    serviceType: "medical_insurance",
    queries: ["城乡居民医保 参保缴费 通知", "医疗保障局 缴费标准 公告", "异地就医 备案 通知"],
    keys: ["医保", "参保", "缴费", "报销", "医疗救助", "异地就医"],
  },
  {
    serviceType: "student_aid",
    queries: ["学生资助 助学金 通知", "生源地信用助学贷款 公告", "家庭经济困难 认定 资助"],
    keys: ["助学", "资助", "奖学金", "助学贷款", "困难认定", "学费"],
  },
  {
    serviceType: "elderly_disability_service",
    queries: ["高龄津贴 护理补贴 通知", "残疾人 两项补贴 公告", "适老化改造 养老服务"],
    keys: ["高龄", "护理补贴", "残疾", "两项补贴", "适老化", "特困", "养老"],
  },
];

const LIMIT = Number(process.argv.find((arg) => arg.startsWith("--limit="))?.split("=")[1] ?? 0);
const DRY = process.argv.includes("--dry");

type Fetched = { url: string; title: string; text: string; publishedAt: string | null; host: string };

/** 分类只看标题：正文里出现“医疗”两个字，不足以说明这是一条医保政策。 */
const TITLE_KEYS: Array<{ serviceType: string; keys: string[] }> = [
  { serviceType: "medical_insurance", keys: ["医保", "医疗", "参保", "缴费", "报销", "异地就医", "大病保险"] },
  { serviceType: "student_aid", keys: ["助学", "资助", "奖学金", "助学贷款", "学费", "困难认定", "勤工"] },
  { serviceType: "elderly_disability_service", keys: ["残疾", "高龄", "老年", "养老", "护理补贴", "特困", "适老化", "两项补贴"] },
];

/** 统计月报、公示名单、采购公告不是政策条文，进来只会稀释检索质量。 */
const NOISE_TITLE = /统计月报|情况统计|数据发布|公示名单|采购|招标|中标|招聘|培训通知|会议|工作动态|新闻报道/;

function classifyTitle(title: string): string | null {
  if (NOISE_TITLE.test(title)) return null;
  for (const item of TITLE_KEYS) {
    if (item.keys.some((key) => title.includes(key))) return item.serviceType;
  }
  return null;
}

function detectRegion(text: string): string {
  const hit = PROVINCES.find((province) => text.includes(province) || text.includes(province.slice(0, 2)));
  return hit ?? "全国";
}

function detectDate(text: string): string | null {
  const match = text.match(/(20\d{2})\s*[年\-/]\s*(\d{1,2})\s*[月\-/]\s*(\d{1,2})/);
  if (!match) return null;
  const [, year, month, day] = match;
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

function summarize(text: string, keys: string[]): string {
  const sentences = text
    .split(/[。；\n]/)
    .map((item) => item.replace(/\s+/g, " ").trim())
    .filter((item) => item.length >= 20 && item.length <= 180);
  const scored = sentences
    .map((sentence) => ({ sentence, hits: keys.filter((key) => sentence.includes(key)).length }))
    .sort((a, b) => b.hits - a.hits);
  return (scored[0]?.sentence ?? sentences[0] ?? text.slice(0, 160)).slice(0, 200);
}

function isArticleUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    // 首页、栏目页不是政策原文，抓进来只会污染政策库。
    if (parsed.pathname === "/" || parsed.pathname.length < 8) return false;
    if (/index\.(html?|shtml)$/i.test(parsed.pathname)) return false;
    return /(content_|art_|\/art\/|\.shtml|\.html?)/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

async function fetchPage(url: string): Promise<Fetched | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9" },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) return null;
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType && !/html|text/i.test(contentType)) return null;
    const html = (await response.text()).slice(0, 400_000);
    const text = htmlToText(html);
    if (text.length < 200) return null;
    const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);
    return {
      url,
      title: title || url,
      text,
      publishedAt: detectDate(text),
      host: new URL(url).hostname,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const known = new Set(listPolicies().map((item) => item.sourceUrl));
  const jobs: Array<{ query: string; serviceType: string; keys: string[] }> = [];
  for (const topic of TOPICS) {
    for (const province of PROVINCES) {
      // 每个省份的三个角度各查一次：只用一个查询覆盖太窄，官方命中率不够。
      for (const query of topic.queries) {
        jobs.push({ query: `${province} ${query.replace("通知", "")} 官方`, serviceType: topic.serviceType, keys: topic.keys });
      }
    }
  }
  const selected = LIMIT ? jobs.slice(0, LIMIT) : jobs;
  console.log(`共 ${selected.length} 条检索任务，开始抓取…`);

  let inserted = 0;
  let scanned = 0;
  for (const [index, job] of selected.entries()) {
    if (index > 0 && index % 10 === 0) console.log(`进度 ${index}/${selected.length}，已入库 ${inserted} 条`);
    const outcome = await searchWeb(job.query);
    const official = outcome.results
      .filter((result) => isOfficialUrl(result.url) && !known.has(result.url) && isArticleUrl(result.url))
      .slice(0, 3);

    let saved = 0;
    for (const result of official) {
      scanned += 1;
      const page = await fetchPage(result.url);
      const title = (page?.title ?? result.title).slice(0, 120);
      // 标题必须直接命中事项关键词，避免把门户首页、新闻列表当成政策条文。
      if (!title || !job.keys.some((key) => title.includes(key))) continue;
      const body = page?.text ?? result.snippet;
      const quote = page ? summarize(page.text, job.keys) : result.snippet.replace(/\s+/g, " ").trim().slice(0, 200);
      if (quote.length < 40) continue;
      const serviceType = classifyTitle(title);
      if (!serviceType) continue;
      const region = detectRegion(`${title}${body.slice(0, 600)}`);
      const policyId = `web-${createHash("sha1").update(result.url).digest("hex").slice(0, 12)}`;
      if (DRY) {
        console.log(`[dry] ${serviceType}｜${region}｜${title}｜${result.url}`);
      } else {
        savePolicy({
          policyId,
          title: title.replace(/\s*[_|-]\s*中国政府网.*$/, "").slice(0, 120),
          serviceType,
          region,
          effectiveAt: page?.publishedAt ?? null,
          expiredAt: null,
          quote,
          sourceUrl: result.url,
          section: page?.publishedAt ? `${page.publishedAt.slice(0, 4)} 年发布` : "官方发布",
          relevance: region === "全国" ? 0.72 : 0.78,
          applicabilityReason: page
            ? `来自 ${new URL(result.url).hostname} 官方发布，抓取于 ${new Date().toISOString().slice(0, 10)}；具体执行口径以原文为准。`
            : `来自 ${new URL(result.url).hostname} 检索摘要（原文页未能抓取），以链接原文为准。`,
          origin: "local",
        });
      }
      known.add(result.url);
      inserted += 1;
      saved += 1;
      if (saved >= 3) break;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  console.log(`完成：扫描 ${scanned} 个官方链接，入库 ${inserted} 条。`);
  if (!DRY && inserted > 0) console.log("下一步：运行 npx tsx scripts/embed-policies.ts 为新增条目补向量。");
}

void main().catch((error) => {
  console.error("抓取失败：", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

// 保证脚本在无网络时也能优雅退出
process.on("unhandledRejection", () => {
  if (!existsSync(".data")) console.error("提示：数据库目录不存在，请先启动过一次应用。");
});
