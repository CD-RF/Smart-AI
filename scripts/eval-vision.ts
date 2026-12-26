/**
 * 视觉字段抽取评测：对 tests/fixtures/materials 下的样张逐张抽取，与 ground-truth 比对。
 *
 * 用法：npx tsx scripts/eval-vision.ts
 * 输出：逐张结果 + 各字段准确率 + 总体准确率。低于阈值时以非 0 退出码结束。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { extractMaterialFields } from "@/lib/documents/vision";
import { loadLocalEnv } from "./env";

loadLocalEnv();

type Truth = {
  id: string;
  file: string;
  documentType: string | null;
  year: string | null;
  amount: string | null;
  issuer: string | null;
  hasSeal: boolean | null;
  idTail: string | null;
  masked?: string[];
  note?: string;
};

const DIR = path.join(process.cwd(), "tests", "fixtures", "materials");
const REAL_DIR = path.join(DIR, "real");
const THRESHOLD = 0.9;

const ISSUER_KEYS = ["税务局", "医疗保障局", "医保局", "民政局", "残疾人联合会", "残联", "学生资助", "招生", "银行"];

function amountValue(value: string | null): number | null {
  if (!value) return null;
  const match = value.replace(/,/g, "").match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const number = Number(match[1]);
  if (!Number.isFinite(number)) return null;
  return value.includes("万元") ? number * 10000 : number;
}

function issuerHit(value: string | null, truth: string): boolean {
  if (!value) return false;
  const key = ISSUER_KEYS.find((item) => truth.includes(item));
  if (key) return value.includes(key);
  return value.includes(truth.slice(0, 2));
}

/**
 * 真实版式集：只评估“能确定的字段”，并单独统计“遮挡字段上有没有编造”。
 * 真实票据打码后本来就读不到姓名/编号，编造比漏识别更危险。
 */
async function runReal() {
  const truths = JSON.parse(readFileSync(path.join(REAL_DIR, "ground-truth.json"), "utf8")) as Truth[];
  let hit = 0;
  let total = 0;
  let refused = 0;
  let maskedTotal = 0;
  const hallucinations: string[] = [];

  for (const truth of truths) {
    const buffer = readFileSync(path.join(REAL_DIR, truth.file));
    const dataUrl = `data:image/png;base64,${buffer.toString("base64")}`;
    const result = await extractMaterialFields(dataUrl);
    if (!result) {
      console.log(`${truth.id}  抽取失败`);
      continue;
    }

    const marks: string[] = [];
    const check = (label: string, ok: boolean) => {
      total += 1;
      if (ok) hit += 1;
      marks.push(`${label}${ok ? "✓" : "✗"}`);
    };

    if (truth.documentType !== null) check("类型", result.documentType === truth.documentType);
    if (truth.year !== null) check("年度", result.year === truth.year);
    if (truth.amount !== null) check("金额", amountValue(result.amount) === amountValue(truth.amount));
    if (truth.issuer !== null) check("单位", issuerHit(result.issuer, truth.issuer));
    if (truth.hasSeal !== null) check("印章", result.hasSeal === truth.hasSeal);
    if (truth.idTail !== null) check("尾号", result.idTail === truth.idTail);

    for (const field of truth.masked ?? []) {
      maskedTotal += 1;
      const value = (result as unknown as Record<string, unknown>)[field];
      if (value === null || value === undefined || value === "") refused += 1;
      else hallucinations.push(`${truth.id}.${field}=${JSON.stringify(value)}`);
    }

    console.log(`${truth.id}  ${marks.join(" ") || "（无可评估字段）"}`);
  }

  console.log("\n可评估字段准确率：", total ? `${hit}/${total} = ${((hit / total) * 100).toFixed(0)}%` : "无");
  console.log(`遮挡字段拒绝率：${refused}/${maskedTotal}`);
  console.log(hallucinations.length ? `编造记录：${hallucinations.join("；")}` : "编造记录：0");
  console.log("\n说明：真实图集只用于验证“真实版式下字段是否读得准、读不到时会不会编”，不替代业务复核。");
}

async function main() {
  if (process.argv.includes("--real")) {
    await runReal();
    return;
  }
  const truths = JSON.parse(readFileSync(path.join(DIR, "ground-truth.json"), "utf8")) as Truth[];
  const stats: Record<string, { hit: number; total: number }> = {
    documentType: { hit: 0, total: 0 },
    year: { hit: 0, total: 0 },
    amount: { hit: 0, total: 0 },
    issuer: { hit: 0, total: 0 },
    hasSeal: { hit: 0, total: 0 },
    idTail: { hit: 0, total: 0 },
  };
  const rows: string[] = [];

  for (const truth of truths) {
    const buffer = readFileSync(path.join(DIR, truth.file));
    const dataUrl = `data:image/png;base64,${buffer.toString("base64")}`;
    const started = Date.now();
    const result = await extractMaterialFields(dataUrl);
    const latency = Date.now() - started;
    if (!result) {
      rows.push(`${truth.id.padEnd(8)} 抽取失败（返回 null）`);
      continue;
    }

    const marks: string[] = [];
    const check = (field: string, ok: boolean) => {
      stats[field].total += 1;
      if (ok) stats[field].hit += 1;
      marks.push(ok ? "✓" : "✗");
    };

    // “其他”类不给明确类型，避免用模糊标签拉低/拉高准确率。
    if (truth.documentType !== "其他") {
      check("documentType", result.documentType === truth.documentType);
    }
    check("year", result.year === truth.year);
    check("amount", amountValue(result.amount) === amountValue(truth.amount));
    check("issuer", issuerHit(result.issuer, truth.issuer ?? ""));
    check("hasSeal", result.hasSeal === truth.hasSeal);
    check("idTail", result.idTail === truth.idTail);

    rows.push(`${truth.id.padEnd(8)} ${marks.join(" ")}  ${String(latency).padStart(5)}ms  ${result.documentType ?? "-"}｜${result.year ?? "-"}｜${result.amount ?? "-"}｜${result.issuer ?? "-"}｜印章${result.hasSeal === null ? "?" : result.hasSeal ? "有" : "无"}`);
  }

  console.log("\n字段顺序：类型 年度 金额 单位 印章 尾号\n");
  rows.forEach((row) => console.log(row));

  console.log("\n字段准确率：");
  let hit = 0;
  let total = 0;
  for (const [field, value] of Object.entries(stats)) {
    hit += value.hit;
    total += value.total;
    const rate = value.total ? (value.hit / value.total) * 100 : 0;
    console.log(`  ${field.padEnd(12)} ${String(value.hit).padStart(2)}/${String(value.total).padEnd(2)}  ${rate.toFixed(1)}%`);
  }
  const overall = total ? hit / total : 0;
  console.log(`\n总体准确率：${(overall * 100).toFixed(1)}%（${hit}/${total}），阈值 ${(THRESHOLD * 100).toFixed(0)}%`);
  if (overall < THRESHOLD) process.exitCode = 1;
}

void main();
