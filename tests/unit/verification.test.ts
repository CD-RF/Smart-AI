import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  claimTerms,
  compareClaim,
  extractFactUnits,
  htmlToText,
  isOfficialUrl,
  pickSnippets,
  verifyClaims,
} from "@/lib/skills/web-verify";
import { executeSkill, toolSchemas } from "@/lib/skills";
import { prepareEvidence } from "@/lib/ai/guidance";
import { policyCoverage } from "@/lib/rag/retriever";
import { getPolicyDraft, listPolicyDrafts, listVerificationRows, reviewPolicyDraft, savePolicyDraft } from "@/lib/store";
import type { SkillContext } from "@/lib/skills/types";

const searchWebMock = vi.fn();

vi.mock("@/lib/ai/web-search", () => ({
  searchWeb: (...args: unknown[]) => searchWebMock(...args),
}));

function context(overrides: Partial<SkillContext> = {}): SkillContext {
  return {
    taskId: "demo_test",
    serviceType: "medical_insurance",
    region: "河南省周口市",
    year: "2027",
    asOf: new Date("2027-12-31"),
    webAllowed: true,
    deadlineAt: Date.now() + 10000,
    trace: [],
    ...overrides,
  };
}

const PAGE_HTML = `<html><head><title>关于 2027 年度城乡居民基本医疗保险参保缴费的通知</title></head>
<body><nav>首页 政务公开 办事服务</nav>
<p>2027年度城乡居民基本医疗保险参保缴费标准为每人每年400元，集中征缴期为9月1日至12月31日。</p>
<p>参保居民可通过税务部门提供的线上渠道缴费，也可以到乡镇（街道）便民服务中心办理。缴费成功后请留存电子凭证，并在三十日后查询参保状态是否生效。</p>
<script>var tracker = "380元";</script></body></html>`;

describe("isOfficialUrl", () => {
  it("识别 gov.cn 及其子域为官方来源", () => {
    expect(isOfficialUrl("https://www.nhsa.gov.cn/art/2027/1/1/art_1.html")).toBe(true);
    expect(isOfficialUrl("https://www.henan.gov.cn/")).toBe(true);
  });

  it("把商业站点与非法地址判为非官方", () => {
    expect(isOfficialUrl("https://www.example.com/policy")).toBe(false);
    expect(isOfficialUrl("not-a-url")).toBe(false);
    // 仅后缀相同不算官方：fakegov.cn 不是 gov.cn 的子域
    expect(isOfficialUrl("https://fakegov.cn/")).toBe(false);
  });

  it("支持通过环境变量追加地方政务域名", () => {
    process.env.WEB_VERIFY_DOMAIN_ALLOWLIST = "zjzwfw.cn";
    try {
      expect(isOfficialUrl("https://www.zjzwfw.cn/policy")).toBe(true);
    } finally {
      delete process.env.WEB_VERIFY_DOMAIN_ALLOWLIST;
    }
  });
});

describe("extractFactUnits", () => {
  it("把金额、比例、期限归一成可比较的量", () => {
    expect(extractFactUnits("个人缴费 380元")).toEqual(["380元"]);
    expect(extractFactUnits("补助 1.2万元")).toEqual(["12000元"]);
    expect(extractFactUnits("报销比例 60%")).toEqual(["60%"]);
    expect(extractFactUnits("限 30个工作日办结")).toEqual(["30天"]);
  });

  it("没有带单位数字时返回空数组，而不是瞎猜", () => {
    expect(extractFactUnits("没有数字的句子")).toEqual([]);
    expect(extractFactUnits("电话 12393")).toEqual([]);
  });
});

describe("compareClaim", () => {
  const claim = "城乡居民基本医疗保险参保缴费：个人缴费标准为380元，集中征缴期为9月1日至12月31日。";

  it("官网数值与本地条目一致时判为一致", () => {
    const result = compareClaim(claim, ["2027年度城乡居民基本医疗保险参保缴费标准为每人每年380元，集中征缴期为9月1日至12月31日。"]);

    expect(result.verdict).toBe("consistent");
    expect(result.confidence).toBeGreaterThanOrEqual(0.6);
  });

  it("官网数值与本地条目不一致时判为冲突，并指出本地数值", () => {
    const result = compareClaim(claim, ["2027年度城乡居民基本医疗保险参保缴费标准为每人每年400元，集中征缴期为9月1日至12月31日。"]);

    expect(result.verdict).toBe("conflicting");
    expect(result.note).toContain("380元");
    expect(result.snippet).toContain("400元");
  });

  it("官网页面与该条目无关时判为无法核验，而不是冲突", () => {
    const result = compareClaim(claim, ["本页面介绍的是残疾人证办理流程和评定医院地址。"]);

    expect(result.verdict).toBe("unverified");
    expect(result.confidence).toBeLessThan(0.5);
  });

  it("没有任何段落时判为无法核验", () => {
    expect(compareClaim(claim, []).verdict).toBe("unverified");
  });
});

describe("htmlToText 与 pickSnippets", () => {
  it("去掉导航、脚本后只留正文", () => {
    const text = htmlToText(PAGE_HTML);

    expect(text).toContain("参保缴费标准为每人每年400元");
    expect(text).not.toContain("首页 政务公开");
    expect(text).not.toContain("tracker");
  });

  it("只挑出与声明相关的句子", () => {
    const text = htmlToText(PAGE_HTML);
    const snippets = pickSnippets(text, claimTerms("城乡居民基本医疗保险参保缴费标准"), 2);

    expect(snippets.length).toBeGreaterThan(0);
    expect(snippets[0]).toContain("400元");
  });
});

describe("Skill 注册表", () => {
  it("关闭联网时不下发 web_verify，避免模型调用不存在的通道", () => {
    const names = toolSchemas({ webAllowed: false }).map((tool) => tool.function.name);

    expect(names).toContain("policy_search");
    expect(names).not.toContain("web_verify");
  });

  it("policy_search 返回条目 id 与覆盖率，便于模型改写检索词再查", async () => {
    const result = await executeSkill(
      "policy_search",
      { query: "医保 参保 缴费 标准", limit: 3, region: "测试地区" },
      context({ region: "测试地区" }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { hits: Array<{ policyId: string }>; coverage: { covered: boolean } };
    expect(data.hits.length).toBeGreaterThan(0);
    expect(data.hits[0].policyId).toMatch(/^[a-z0-9-]+$/i);
    // 无人收录的占位地区：覆盖率应如实报告未覆盖，而不是假装有地方条目
    expect(data.coverage.covered).toBe(false);
    expect(result.meta.citeIds.length).toBe(data.hits.length);
  });

  it("模型改参数也串不到别的事项库", async () => {
    const result = await executeSkill("policy_search", { query: "助学 资助 贷款", serviceType: "student_aid" }, context());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const hits = (result.data as { hits: Array<{ serviceType: string }> }).hits;
    expect(hits.length).toBeGreaterThan(0);
    // 任务事项是医保，模型传 student_aid 也不能改检索范围
    expect(hits.every((hit) => hit.serviceType === "medical_insurance")).toBe(true);
  });

  it("policy_get 对不存在的 id 直接报错，不编造条目", async () => {
    const result = await executeSkill("policy_get", { policyId: "not-exist-001" }, context());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("NOT_FOUND");
  });

  it("关闭联网时 web_verify 返回 WEB_DISABLED", async () => {
    const result = await executeSkill("web_verify", { claims: ["缴费标准为 380 元"] }, context({ webAllowed: false }));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("WEB_DISABLED");
  });

  it("未知工具给出可用工具清单，便于模型自我纠正", async () => {
    const result = await executeSkill("policy_delete", {}, context());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("UNKNOWN_SKILL");
    expect(result.error.message).toContain("policy_search");
  });

  it("每次调用都写入 trace，答辩时可回溯模型查了几次", async () => {
    const ctx = context();
    await executeSkill("policy_coverage", {}, ctx);

    expect(ctx.trace).toHaveLength(1);
    expect(ctx.trace[0]).toMatchObject({ name: "policy_coverage", ok: true });
  });
});

describe("policyCoverage", () => {
  it("已收录省份判为覆盖，未收录地区如实报告未覆盖", () => {
    expect(policyCoverage("medical_insurance", "河南省").covered).toBe(true);
    expect(policyCoverage("medical_insurance", "测试地区").covered).toBe(false);
  });
});

describe("verifyClaims", () => {
  beforeEach(() => {
    searchWebMock.mockReset();
    searchWebMock.mockResolvedValue({
      used: true,
      provider: "测试通道",
      results: [
        { title: "关于 2027 年度城乡居民医保参保缴费的通知", url: "https://www.nhsa.gov.cn/art/2027/notice.html", snippet: "通知全文" },
        { title: "某商业转载", url: "https://www.example.com/news/1.html", snippet: "转载" },
      ],
      note: null,
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(PAGE_HTML, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    })));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("只抓官方域名，冲突时落核验记录与待入库草稿", async () => {
    const outcome = await verifyClaims(
      [{ id: "national-medical-2026-01", policyId: "national-medical-2026-01", title: "城乡居民基本医疗保险参保缴费", text: "城乡居民基本医疗保险参保缴费：个人缴费标准为380元。" }],
      { taskId: "demo_verify_1", region: "河南省周口市", year: "2027", serviceType: "medical_insurance", regionCovered: false },
    );

    const verification = outcome.results.get("national-medical-2026-01");
    expect(verification?.verdict).toBe("conflicting");
    expect(verification?.sources[0].url).toContain("nhsa.gov.cn");
    expect(outcome.web.verification).toMatchObject({ checked: 1, conflicting: 1 });
    expect(outcome.trace.pagesFetched).toBe(1);

    const rows = listVerificationRows("demo_verify_1");
    expect(rows[0]).toMatchObject({ policyId: "national-medical-2026-01", verdict: "conflicting" });

    const draft = listPolicyDrafts("pending").find((item) => item.policyId === "national-medical-2026-01");
    expect(draft?.verdict).toBe("conflicting");
    expect(draft?.sourceUrl).toContain("nhsa.gov.cn");
  });

  it("抓不到官方页面时全部按未核验处理，不冒充查过", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("forbidden", { status: 403 })));

    const outcome = await verifyClaims(
      [{ id: "x1", title: "医保缴费", text: "个人缴费380元。" }],
      { taskId: "demo_verify_2", region: "某省", serviceType: "medical_insurance", regionCovered: true },
    );

    expect(outcome.web.used).toBe(false);
    expect(outcome.web.verification).toMatchObject({ checked: 1, unverified: 1 });
    expect(outcome.results.get("x1")?.sources).toEqual([]);
  });
});

describe("prepareEvidence", () => {
  const evidence = [{
    policyId: "national-medical-2026-99",
    title: "城乡居民基本医疗保险参保缴费",
    serviceType: "medical_insurance",
    region: "全国",
    effectiveAt: "2026-01-01",
    expiredAt: null,
    quote: "个人缴费标准由各统筹地区公布。",
    sourceUrl: "https://www.nhsa.gov.cn/",
    relevance: 0.9,
    applicabilityReason: "全国摘要",
    origin: "local" as const,
  }];

  beforeEach(() => {
    searchWebMock.mockReset();
    searchWebMock.mockResolvedValue({
      used: true,
      provider: "测试通道",
      results: [{ title: "医保缴费通知", url: "https://www.nhsa.gov.cn/art/2027/notice.html", snippet: "全文" }],
      note: null,
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(PAGE_HTML, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    })));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("关闭核验时不发网络请求，证据保持原样", async () => {
    const prepared = await prepareEvidence({
      message: "医保缴费",
      serviceType: "medical_insurance",
      region: "甘肃省兰州市",
      evidence,
      verify: "off",
    });

    expect(searchWebMock).not.toHaveBeenCalled();
    expect(prepared.web.used).toBe(false);
    expect(prepared.evidence[0].verification).toBeUndefined();
  });

  it("用户主动核验时把结论挂回每条证据", async () => {
    const prepared = await prepareEvidence({
      message: "医保缴费",
      serviceType: "medical_insurance",
      region: "甘肃省白银市",
      year: "2027",
      evidence: [{ ...evidence[0], quote: "个人缴费标准为380元。" }],
      verify: "always",
    });

    expect(prepared.web.used).toBe(true);
    expect(prepared.evidence[0].verification?.verdict).toBe("conflicting");
    expect(prepared.evidence[0].verification?.sources[0].url).toContain("nhsa.gov.cn");
  });
});

describe("核验草稿回流", () => {
  it("同一官网地址不会重复建草稿，审核后状态落定", () => {
    const draft = savePolicyDraft({
      id: "draft_test_1",
      policyId: "national-medical-2026-01",
      title: "居民医保缴费标准",
      serviceType: "medical_insurance",
      region: "河南省周口市",
      quote: "缴费标准为每人每年400元。",
      sourceUrl: "https://www.nhsa.gov.cn/art/2027/draft.html",
      claim: "个人缴费380元",
      verdict: "conflicting",
      confidence: 0.75,
      createdAt: new Date().toISOString(),
    });

    const duplicate = savePolicyDraft({ ...draft, id: "draft_test_2" });
    expect(duplicate.id).toBe(draft.id);

    const reviewed = reviewPolicyDraft(draft.id, "rejected");
    expect(reviewed?.status).toBe("rejected");
    expect(getPolicyDraft(draft.id)?.status).toBe("rejected");
  });
});
