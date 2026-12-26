/**
 * 政策向量化：把本地政策条目写进 policy_vectors 表，供混合检索使用。
 *
 * 用法：
 *   npx tsx scripts/embed-policies.ts            # 只补新增/变更的条目
 *   npx tsx scripts/embed-policies.ts --force    # 全部重算
 *
 * 未配置 DASHSCOPE_API_KEY 时直接退出，检索会自动退回关键词模式。
 */
import { listPolicies, listPolicyVectors, savePolicyVector } from "@/lib/store";
import { dashscopeConfigured, embedTexts, EMBEDDING_DIM, embeddingModel } from "@/lib/ai/dashscope";
import { policyEmbeddingText } from "@/lib/rag/vector";
import { loadLocalEnv } from "./env";

loadLocalEnv();

const BATCH = 10;

async function main() {
  if (!dashscopeConfigured()) {
    console.error("未配置 DASHSCOPE_API_KEY，跳过向量化；检索会使用关键词模式。");
    process.exit(0);
  }

  const force = process.argv.includes("--force");
  const policies = listPolicies();
  const existing = new Set(force ? [] : listPolicyVectors(embeddingModel(), EMBEDDING_DIM).map((item) => item.policyId));
  const todo = policies.filter((item) => !existing.has(item.policyId));

  console.log(`共 ${policies.length} 条，已有向量 ${existing.size} 条，本次处理 ${todo.length} 条。`);
  if (!todo.length) return;

  let done = 0;
  for (let index = 0; index < todo.length; index += BATCH) {
    const batch = todo.slice(index, index + BATCH);
    const vectors = await embedTexts(batch.map(policyEmbeddingText));
    if (!vectors) {
      console.error(`第 ${index + 1} 批向量化失败，已停止；已完成的条目仍然可用。`);
      process.exitCode = 1;
      return;
    }
    batch.forEach((policy, offset) => {
      savePolicyVector(policy.policyId, vectors[offset], embeddingModel());
      done += 1;
    });
    console.log(`已完成 ${done}/${todo.length}`);
  }
  console.log(`向量库写入完成，共 ${done} 条。`);
}

void main();
