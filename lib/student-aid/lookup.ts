import { aidSchools, type AidNotice, type AidSchool } from "./catalog";
import { findUniversity, normalizeSchoolKey, universities, type University } from "./universities";

export type AidLookupResult =
  | { kind: "verified"; school: AidSchool; applications: AidNotice[]; results: AidNotice[]; history: AidNotice[] }
  | { kind: "directory"; school: University; applications: AidNotice[]; results: AidNotice[]; history: AidNotice[] };

export function normalizeAcademicYear(value: string): string | null {
  const match = value.trim().match(/^(20\d{2})\s*[-－—–至/]\s*(20\d{2})(?:\s*学年)?$/);
  if (!match || Number(match[2]) !== Number(match[1]) + 1) return null;
  return `${match[1]}-${match[2]}`;
}

export function currentAcademicYear(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit",
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const start = month >= 9 ? year : year - 1;
  return `${start}-${start + 1}`;
}

/** 学校全称与省略括号的写法都参与比对，如「某某大学(北京)」「某某大学北京」。 */
function comparableKeys(label: string): string[] {
  const key = normalizeSchoolKey(label);
  if (!key) return [];
  const compact = key.replace(/[()]/g, "");
  return compact && compact !== key ? [key, compact] : [key];
}

const schoolKeyIndex: readonly { key: string; name: string }[] = (() => {
  const byKey = new Map<string, string>();
  const add = (label: string, canonical: string) => {
    for (const key of comparableKeys(label)) {
      if (!byKey.has(key)) byKey.set(key, canonical);
    }
  };
  for (const school of aidSchools) {
    for (const label of [school.name, ...school.aliases]) add(label, school.name);
  }
  for (const school of universities) add(school.name, school.name);
  // 长名称优先，避免「中国矿业大学（北京）」被误认成「中国矿业大学」。
  return [...byKey].map(([key, name]) => ({ key, name })).sort((a, b) => b.key.length - a.key.length);
})();

function matchedSchoolName(message: string): string {
  const hit = schoolKeyIndex.find(({ key }) => message.includes(key));
  if (!hit) return "";
  const start = message.indexOf(hit.key);
  const remaining = `${message.slice(0, start)}\u0000${message.slice(start + hit.key.length)}`;
  // 同一句话里还出现另一所学校时按不确定处理，不把两所学校混成一条查询。
  return schoolKeyIndex.some(({ key, name }) => name !== hit.name && remaining.includes(key)) ? "" : hit.name;
}

export function identifySchool(message: string) {
  const name = matchedSchoolName(normalizeSchoolKey(message));
  return name ? findUniversity(name) : null;
}

export function inferAidLookup(message: string): { school: string; academicYear: string } | null {
  if (!/助学金|学生资助|高校资助/.test(message) || /生源地|贷款|绿色通道|新生专项资助/.test(message)) return null;
  if (/奖学金/.test(message) && !/助学金/.test(message)) return null;
  const schools = matchedSchoolName(normalizeSchoolKey(message));
  const years = Array.from(message.matchAll(/20\d{2}\s*[-－—–至/]\s*20\d{2}/g),
    ([year]) => normalizeAcademicYear(year)).filter((year): year is string => Boolean(year));
  const mentionsYear = /20\d{2}|上学年|上一学年|往年|去年|明年|下学年/.test(message);
  return {
    school: schools,
    academicYear: years.length === 1 ? years[0] : mentionsYear ? "" : currentAcademicYear(),
  };
}

/** 原话里识别出的学校上下文：学校信息来自教育部名单，校方通知来自已核验目录。 */
export type AidContext = {
  school: string;
  academicYear: string;
  /** 教育部《全国高等学校名单》里的学校信息；名单外的名称没有这一项。 */
  university: University | null;
  /** 只有学校与学年都已确定时才有值。 */
  result: AidLookupResult | null;
};

export function inferAidContext(message: string): AidContext | null {
  const scope = inferAidLookup(message);
  if (!scope) {
    const university = identifySchool(message);
    const period = message.match(/20\d{2}\s*[-－—–至/]\s*20\d{2}/)?.[0] ?? "";
    return university ? { school: university.name, university, academicYear: normalizeAcademicYear(period) ?? "", result: null } : null;
  }
  if (!scope.school) return null;
  const result = scope.academicYear ? lookupAidNotices(scope.school, scope.academicYear) : null;
  const school = result?.school.name ?? scope.school;
  return { school, academicYear: scope.academicYear, university: findUniversity(school), result };
}

export function lookupAidNotices(schoolName: string, academicYear: string, catalog: readonly AidSchool[] = aidSchools): AidLookupResult | null {
  const year = normalizeAcademicYear(academicYear);
  const key = normalizeSchoolKey(schoolName);
  if (!year || !key) return null;
  const compact = key.replace(/[()]/g, "");
  const school = catalog.find(({ name, aliases }) => [name, ...aliases].some((label) => {
    const keys = comparableKeys(label);
    return keys.includes(key) || keys.includes(compact);
  }));
  if (school) {
    const notices = school.notices.filter((notice) => notice.status === "verified");
    return {
      kind: "verified",
      school,
      applications: notices.filter((notice) => notice.academicYear === year && notice.kind === "application"),
      results: notices.filter((notice) => notice.academicYear === year && notice.kind === "result"),
      history: notices.filter((notice) => notice.academicYear < year)
        .sort((a, b) => b.academicYear.localeCompare(a.academicYear)),
    };
  }
  const university = findUniversity(schoolName);
  if (!university) return null;
  return { kind: "directory", school: university, applications: [], results: [], history: [] };
}
