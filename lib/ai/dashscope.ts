import { maskSensitiveText } from "@/lib/security/pii";

/**
 * 阿里云百炼（DashScope）能力封装：向量、重排、视觉理解。
 *
 * 设计原则与 DeepSeek 一致：任何一步失败都返回 null，由调用方降级到规则/关键词，
 * 不允许因为外部服务不可用而打断办理流程。
 */

const BASE = (process.env.DASHSCOPE_BASE_URL?.trim() || "https://dashscope.aliyuncs.com").replace(/\/+$/, "");

export function dashscopeConfigured(): boolean {
  return Boolean(process.env.DASHSCOPE_API_KEY?.trim());
}

function apiKey(): string {
  return process.env.DASHSCOPE_API_KEY?.trim() ?? "";
}

export const EMBEDDING_DIM = 1024;

export function embeddingModel(): string {
  return process.env.DASHSCOPE_EMBEDDING_MODEL?.trim() || "text-embedding-v3";
}

export function rerankModel(): string {
  return process.env.DASHSCOPE_RERANK_MODEL?.trim() || "gte-rerank-v2";
}

export function visionModel(): string {
  return process.env.DASHSCOPE_VLM_MODEL?.trim() || "qwen3-vl-plus";
}

export function chatModel(): string {
  return process.env.DASHSCOPE_CHAT_MODEL?.trim() || "qwen-plus";
}

async function postJson(path: string, body: unknown, timeoutMs: number): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey()}` },
      body: JSON.stringify(body),
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) {
      if (process.env.DASHSCOPE_DEBUG === "1") console.error("[dashscope] http", response.status);
      return null;
    }
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** text-embedding-v3 单次最多 10 条，这里分批串行，避免一次打爆接口。 */
const EMBED_BATCH = 10;

export async function embedTexts(texts: string[]): Promise<number[][] | null> {
  if (!dashscopeConfigured() || !texts.length) return null;
  const cleaned = texts.map((text) => maskSensitiveText(text).replace(/\s+/g, " ").trim().slice(0, 2000));
  const vectors: number[][] = [];
  for (let index = 0; index < cleaned.length; index += EMBED_BATCH) {
    const batch = cleaned.slice(index, index + EMBED_BATCH);
    const payload = await postJson("/compatible-mode/v1/embeddings", {
      model: embeddingModel(),
      input: batch,
      dimensions: EMBEDDING_DIM,
      encoding_format: "float",
    }, texts.length === 1 ? 3000 : 20000);
    const rows = (payload as { data?: Array<{ index?: number; embedding?: number[] }> } | null)?.data;
    if (!Array.isArray(rows) || rows.length !== batch.length) return null;
    const sorted = [...rows].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    for (const row of sorted) {
      if (!Array.isArray(row.embedding) || row.embedding.length !== EMBEDDING_DIM || !row.embedding.every(Number.isFinite)) return null;
      vectors.push(row.embedding);
    }
  }
  return vectors;
}

export type RerankHit = { index: number; score: number };

export async function rerankTexts(query: string, documents: string[], topN = 6): Promise<RerankHit[] | null> {
  if (!dashscopeConfigured() || !documents.length) return null;
  const payload = await postJson("/api/v1/services/rerank/text-rerank/text-rerank", {
    model: rerankModel(),
    input: { query: maskSensitiveText(query).slice(0, 500), documents: documents.map((doc) => doc.slice(0, 1500)) },
    parameters: { return_documents: false, top_n: Math.min(topN, documents.length) },
  }, 3500);
  const rows = (payload as { output?: { results?: Array<{ index?: number; relevance_score?: number }> } } | null)
    ?.output?.results;
  if (!Array.isArray(rows)) return null;
  return rows
    .filter((row) => Number.isInteger(row.index) && Number.isFinite(row.relevance_score) && Number(row.index) >= 0 && Number(row.index) < documents.length)
    .map((row) => ({ index: Number(row.index), score: Number(row.relevance_score) || 0 }));
}

function extractJson(text: string): unknown | null {
  const unfenced = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try {
    return JSON.parse(unfenced);
  } catch {
    const start = unfenced.indexOf("{");
    const end = unfenced.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      return JSON.parse(unfenced.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

/**
 * 视觉理解：图片 + 提示词 → 结构化 JSON。
 * 只用于材料识别这类“看图填字段”的任务，不参与政策结论生成。
 */
export async function visionJson(prompt: string, imageDataUrl?: string, timeoutMs = 25000): Promise<unknown | null> {
  if (!dashscopeConfigured()) return null;
  const content: Array<Record<string, unknown>> = [];
  if (imageDataUrl) content.push({ type: "image_url", image_url: { url: imageDataUrl } });
  content.push({ type: "text", text: prompt });
  const payload = await postJson("/compatible-mode/v1/chat/completions", {
    model: visionModel(),
    temperature: 0,
    max_tokens: 700,
    messages: [
      { role: "system", content: "你是材料信息抽取器，只输出 JSON，不输出解释。" },
      { role: "user", content },
    ],
  }, timeoutMs);
  const message = (payload as { choices?: Array<{ message?: { content?: unknown } }> } | null)?.choices?.[0]?.message;
  const text = typeof message?.content === "string" ? message.content : "";
  return text ? extractJson(text) : null;
}

/** 使用已配置的百炼兼容接口。超时或非 JSON 时由咨询模块回退到本地规则。 */
export async function consultationJson(system: string, user: string, planning: boolean): Promise<unknown | null> {
  if (!dashscopeConfigured()) return null;
  const payload = await postJson("/compatible-mode/v1/chat/completions", {
    model: chatModel(),
    response_format: { type: "json_object" },
    temperature: 0.1,
    max_tokens: planning ? 800 : 2400,
    messages: [
      { role: "system", content: system },
      { role: "user", content: maskSensitiveText(user) },
    ],
  }, planning ? 12000 : 30000);
  const content = (payload as { choices?: Array<{ message?: { content?: unknown } }> } | null)?.choices?.[0]?.message?.content;
  return typeof content === "string" ? extractJson(content) : null;
}
