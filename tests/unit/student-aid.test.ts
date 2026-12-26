import { expect, it } from "vitest";
import type { AidSchool } from "../../lib/student-aid/catalog";
import { currentAcademicYear, inferAidContext, inferAidLookup, lookupAidNotices } from "../../lib/student-aid/lookup";
import { offlineGuidance } from "../../lib/ai/guidance";
import { findUniversity, universities, universityCounts } from "../../lib/student-aid/universities";
import { detectedForm } from "../../lib/student-aid/material-check";

it("uses the start of September in China for the default academic year", () => {
  expect(currentAcademicYear(new Date("2026-08-31T15:59:59Z"))).toBe("2025-2026");
  expect(currentAcademicYear(new Date("2026-08-31T16:00:00Z"))).toBe("2026-2027");
});

it("prefills the known school and an explicit academic year without requiring an address", () => {
  expect(inferAidLookup("广州商学院 2025—2026 学年助学金")).toEqual({
    school: "广州商学院",
    academicYear: "2025-2026",
  });
  expect(inferAidLookup("广州商学院往年助学金")?.academicYear).toBe("");
  expect(inferAidLookup("广州商学院 2024-2026 学年助学金")?.academicYear).toBe("");
  expect(inferAidLookup("广州商学院生源地助学贷款")).toBeNull();
});

it("keeps same-year application notices separate from results, earlier years and other schools", () => {
  const school: AidSchool = {
    name: "测试大学",
    aliases: [],
    noticeBoard: "https://example.org/notices",
    contact: "https://example.org/contact",
    notices: [
      { academicYear: "2026-2027", kind: "application", title: "当年申请", url: "https://example.org/apply", status: "verified" },
      { academicYear: "2026-2027", kind: "application", title: "已撤回", url: "https://example.org/withdrawn", status: "withdrawn" },
      { academicYear: "2026-2027", kind: "result", title: "当年公示", url: "https://example.org/result", status: "verified" },
      { academicYear: "2025-2026", kind: "application", title: "往年申请", url: "https://example.org/old", status: "verified" },
      { academicYear: "2027-2028", kind: "application", title: "下一年申请", url: "https://example.org/next", status: "verified" },
    ],
  };
  const result = lookupAidNotices("测试大学", "2026-2027", [school]);
  expect(result?.applications.map(({ title }) => title)).toEqual(["当年申请"]);
  expect(result?.results.map(({ title }) => title)).toEqual(["当年公示"]);
  expect(result?.history.map(({ title }) => title)).toEqual(["往年申请"]);
  expect(lookupAidNotices("其他大学", "2026-2027", [school])).toBeNull();
  expect(lookupAidNotices("测试大学", "2026-2028", [school])).toBeNull();
});

it("separates no upload, an unreadable label and a detected label", () => {
  expect(detectedForm([])).toBe("not-uploaded");
  expect(detectedForm(["材料名称：[遮挡]"])).toBe("unclear");
  expect(detectedForm(["国家 助学金\n申请表"])).toBe("detected");
});

it("contains the full national list of higher education institutions", () => {
  expect(universityCounts).toEqual({ total: 3196, ordinary: 2952, adult: 244, undergraduate: 1412, junior: 1540 });
  expect(universities).toHaveLength(3196);
  expect(new Set(universities.map(({ name }) => name)).size).toBe(3196);
  expect(universities.some(({ name, place, level }) => name === "清华大学" && place === "北京市" && level === "本科")).toBe(true);
  expect(universities.some(({ name, level }) => name === "北京市海淀区职工大学" && level === "成人")).toBe(true);
});

it("matches full names with full-width, half-width or omitted parentheses", () => {
  expect(findUniversity("中国石油大学（北京）")?.name).toBe("中国石油大学（北京）");
  expect(findUniversity("中国石油大学(北京)")?.name).toBe("中国石油大学（北京）");
  expect(findUniversity("中国石油大学北京")?.name).toBe("中国石油大学（北京）");
  expect(findUniversity(" 清华大学 ")?.name).toBe("清华大学");
  expect(findUniversity("不存在的测试大学")).toBeNull();
});

it("recognizes any school in the national list and keeps longer school names intact", () => {
  expect(inferAidLookup("清华大学 2026—2027 学年助学金")).toEqual({
    school: "清华大学",
    academicYear: "2026-2027",
  });
  expect(inferAidLookup("北京科技大学天津学院 2026-2027 学年国家助学金")?.school).toBe("北京科技大学天津学院");
  expect(inferAidLookup("中国矿业大学（北京）2026-2027 学年助学金")?.school).toBe("中国矿业大学（北京）");
  expect(inferAidLookup("广州商学院和中国石油大学（北京）的助学金")?.school).toBe("");
  expect(inferAidLookup("某某大学 2026-2027 学年助学金")).toEqual({ school: "", academicYear: "2026-2027" });
});

it("builds school context for any school in the national list and only attaches verified notices when recorded", () => {
  const tsinghua = inferAidContext("清华大学 2026-2027 学年助学金");
  expect(tsinghua?.school).toBe("清华大学");
  expect(tsinghua?.university).toMatchObject({ name: "清华大学", place: "北京市", level: "本科" });
  expect(tsinghua?.result?.kind).toBe("directory");

  const gcc = inferAidContext("广州商学院2026-2027校助学金");
  expect(gcc?.school).toBe("广州商学院");
  expect(gcc?.university).toMatchObject({ name: "广州商学院", place: "广州市", level: "本科" });
  expect(gcc?.result?.kind).toBe("verified");

  expect(inferAidContext("我想查 2026-2027 学年国家助学金怎么申请。")).toBeNull();
});

it("reflects the matched school in rule-based guidance without inventing notice details", () => {
  const message = "清华大学 2026-2027 学年助学金";
  const guidance = offlineGuidance({
    message,
    serviceType: "student_aid",
    region: "北京市海淀区",
    evidence: [],
    aid: inferAidContext(message),
  });
  expect(guidance.understanding).toContain("清华大学（普通高等学校 · 本科，所在地：北京市）");
  expect(guidance.riskNotes.some((note) => note.includes("暂未收录清华大学的校方助学金通知"))).toBe(true);
  expect(guidance.steps.find((step) => /提交申请/.test(step.title))?.where).toContain("清华大学学生资助管理中心");
});

it("returns verified school info or honest directory-only info for the rest of the list", () => {
  const verified = lookupAidNotices("广州商学院", "2026-2027");
  expect(verified?.kind).toBe("verified");
  const directory = lookupAidNotices("清华大学", "2026-2027");
  expect(directory?.kind).toBe("directory");
  expect(directory?.school).toMatchObject({ name: "清华大学", place: "北京市", level: "本科" });
  expect(directory?.applications).toEqual([]);
  expect(directory?.results).toEqual([]);
  expect(directory?.history).toEqual([]);
  expect(lookupAidNotices("不存在的测试大学", "2026-2027")).toBeNull();
});
