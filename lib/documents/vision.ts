import { visionJson, dashscopeConfigured, visionModel } from "@/lib/ai/dashscope";

/**
 * 材料视觉理解：把图片直接读成结构化字段，而不是先 OCR 成一段文字再猜。
 *
 * 与纯 OCR 的区别：
 * - OCR 给的是「一堆字」，模型仍要判断这是什么证件；
 * - 视觉抽取直接给「证件类型 / 年度 / 金额 / 签发机构 / 有无印章」，可做字段级比对。
 *
 * 隐私处理不依赖模型自觉：姓名与证件号在返回前由服务端强制掩码。
 */

export type MaterialExtraction = {
  documentType: string | null;
  holderMasked: string | null;
  idTail: string | null;
  year: string | null;
  amount: string | null;
  issuer: string | null;
  hasSeal: boolean | null;
  issueDate: string | null;
  confidence: number;
  notes: string[];
  source: "vision" | "none";
  model?: string;
};

const DOCUMENT_TYPES = [
  "居民身份证", "户口簿", "社保卡", "医保电子凭证", "缴费凭证", "参保登记表",
  "学生证", "录取通知书", "家庭经济困难认定表", "银行卡",
  "残疾人证", "低保证", "特困证明", "高龄津贴申请表", "其他", "无法判断",
];

const PROMPT = `请从这张图片中抽取材料信息，只输出 JSON，不要解释。

要求：
1. 只写图片上真实可见的内容；看不清或不存在的字段一律填 null，禁止推测。
2. 姓名只保留姓氏，其余用 * 代替（例如“张*”）；身份证号只保留后 4 位。
3. amount 只填一个最主要的金额，带单位（如“380元”）；多个金额时填与缴费/补贴最相关的那个。
4. year 填材料所属年度（四位数字），不是拍照日期。
5. hasSeal：图中明确有红色公章/业务章填 true；整张纸明显没有印章（电子回单、纯表格）填 false；有印章痕迹但盖得不清楚才填 null。
6. confidence 是 0 到 1 的数字，表示整体识别把握。

JSON 字段：
{
  "documentType": "${DOCUMENT_TYPES.slice(0, -2).join("/")}/其他/无法判断",
  "holderMasked": "张*",
  "idTail": "1234",
  "year": "2026",
  "amount": "380元",
  "issuer": "签发或收费单位名称",
  "hasSeal": true,
  "issueDate": "2026-09-01",
  "confidence": 0.8,
  "notes": ["图片倾斜", "下半部分反光"]
}`;

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (!trimmed || trimmed === "null" || trimmed === "无") return null;
  return trimmed.slice(0, max);
}

/** 模型可能返回“张某某”“张三”，这里统一收紧成“张*”。 */
export function maskHolderName(value: string | null): string | null {
  if (!value) return null;
  const cleaned = value.replace(/[＊*]/g, "").trim();
  if (!cleaned) return null;
  if (cleaned.length === 1) return cleaned;
  return `${cleaned.slice(0, 1)}*`;
}

export function maskIdTail(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const digits = String(value).replace(/\D/g, "");
  if (digits.length < 4) return null;
  return digits.slice(-4);
}

export function normalizeYear(value: unknown): string | null {
  const raw = String(value ?? "").match(/(20\d{2})/);
  return raw ? raw[1] : null;
}

export function normalizeAmount(value: unknown): string | null {
  const raw = text(value, 30);
  if (!raw) return null;
  return /元|万元/.test(raw) ? raw : null;
}

export function sanitizeExtraction(raw: unknown): MaterialExtraction | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const documentType = text(record.documentType, 20);
  const confidenceRaw = Number(record.confidence);
  const notes = Array.isArray(record.notes)
    ? record.notes.map((item) => text(item, 40)).filter((item): item is string => Boolean(item)).slice(0, 3)
    : [];
  const hasSeal = typeof record.hasSeal === "boolean" ? record.hasSeal : null;

  return {
    documentType: documentType && documentType !== "无法判断" ? documentType : null,
    holderMasked: maskHolderName(text(record.holderMasked, 20)),
    idTail: maskIdTail(record.idTail),
    year: normalizeYear(record.year),
    amount: normalizeAmount(record.amount),
    issuer: text(record.issuer, 40),
    hasSeal,
    issueDate: /^\d{4}-\d{2}(-\d{2})?$/.test(String(record.issueDate ?? "")) ? String(record.issueDate) : null,
    confidence: Number.isFinite(confidenceRaw) ? Math.min(1, Math.max(0, confidenceRaw)) : 0.5,
    notes,
    source: "vision",
    model: visionModel(),
  };
}

export function visionExtractEnabled(): boolean {
  if (process.env.VISION_EXTRACT_ENABLED === "false") return false;
  return dashscopeConfigured();
}

/**
 * 从图片抽取字段；任何异常返回 null，材料核对退回 OCR 文本路径。
 * @param dataUrl data:image/...;base64,... 形式，调用方负责控制体积
 */
export async function extractMaterialFields(dataUrl: string): Promise<MaterialExtraction | null> {
  if (!visionExtractEnabled() || !dataUrl.startsWith("data:image/")) return null;
  const raw = await visionJson(PROMPT, dataUrl);
  return sanitizeExtraction(raw);
}
