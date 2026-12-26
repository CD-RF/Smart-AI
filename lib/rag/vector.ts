import { dashscopeConfigured, embedTexts, embeddingModel, EMBEDDING_DIM } from "@/lib/ai/dashscope";
import { listPolicyVectors } from "@/lib/store";
import type { PolicyEvidence } from "./types";

/**
 * 向量检索层：只做「语义召回」，不负责硬过滤。
 * 地区、事项、有效期仍由 retriever 的规则层先筛，向量只在候选集里打分，
 * 这样「查学生资助不会返回医保条目」这条底线不会被向量相似度破坏。
 */

const CACHE_TTL = 5 * 60 * 1000;

type Index = { at: number; model: string; items: Array<{ policyId: string; vector: Float32Array }> };

const globalForIndex = globalThis as unknown as { smartAiVectorIndex?: Index };

export function vectorSearchEnabled(): boolean {
  if (process.env.RAG_VECTOR_ENABLED === "false") return false;
  return dashscopeConfigured();
}

function getIndex(): Index {
  const now = Date.now();
  const cached = globalForIndex.smartAiVectorIndex;
  if (cached && cached.model === embeddingModel() && now - cached.at < CACHE_TTL) return cached;
  const items = listPolicyVectors(embeddingModel(), EMBEDDING_DIM).map((row) => ({ policyId: row.policyId, vector: Float32Array.from(row.vector) }));
  const index = { at: now, items, model: embeddingModel() };
  globalForIndex.smartAiVectorIndex = index;
  return index;
}

/** 政策入库/更新后主动失效缓存。 */
export { invalidateVectorIndex } from "@/lib/store";

export function cosine(a: Float32Array, b: Float32Array): number {
  const length = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let index = 0; index < length; index += 1) {
    dot += a[index] * b[index];
    normA += a[index] * a[index];
    normB += b[index] * b[index];
  }
  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/** 检索文本要带地区与事项，否则「报销比例」这类词在所有条目上都很像。 */
export function policyEmbeddingText(item: PolicyEvidence): string {
  return [item.title, item.region ?? "全国", item.section ?? "", item.quote].filter(Boolean).join("｜").slice(0, 1800);
}

const queryCache = new Map<string, { at: number; value: Float32Array }>();

export async function embedQuery(query: string): Promise<Float32Array | null> {
  if (!vectorSearchEnabled()) return null;
  const key = `${embeddingModel()}:${query.slice(0, 2000)}`;
  const cached = queryCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
  const vectors = await embedTexts([query]);
  const first = vectors?.[0];
  if (!first || first.length !== EMBEDDING_DIM) return null;
  const value = Float32Array.from(first);
  if (queryCache.size > 200) queryCache.clear();
  queryCache.set(key, { at: Date.now(), value });
  return value;
}

/** 返回 policyId → 相似度（0~1），只覆盖索引里存在的条目。 */
export function rankByVector(queryVector: Float32Array): Map<string, number> {
  const scores = new Map<string, number>();
  for (const item of getIndex().items) {
    if (item.vector.length !== queryVector.length) continue;
    // 余弦范围 [-1,1]，压到 [0,1] 便于与关键词分相加。
    scores.set(item.policyId, Math.max(0, Math.min(1, (cosine(queryVector, item.vector) + 1) / 2)));
  }
  return scores;
}

export function vectorIndexSize(): number {
  return getIndex().items.length;
}
