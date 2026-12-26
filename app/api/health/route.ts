import { NextResponse } from "next/server";
import { countPolicyVectors, listPolicies } from "@/lib/store";
import { webVerifyEnabled } from "@/lib/skills/web-verify";
import { visionExtractEnabled } from "@/lib/documents/vision";
import { dashscopeConfigured, embeddingModel, EMBEDDING_DIM } from "@/lib/ai/dashscope";
import { activeModelProvider, providerLabel } from "@/lib/ai/model-router";
import { authHealth } from "@/lib/auth/health";

export const dynamic = "force-dynamic";

/**
 * 健康检查同时充当“部署自检”：部署完成后打开 /api/health，
 * 就能看出哪个模型通道真的生效了，不必去翻容器日志。
 * 只暴露开关状态与数量，不暴露任何 Key。
 */
export async function GET() {
  const provider = activeModelProvider();
  const modelConfigured = provider !== "rules";
  const vectorCount = countPolicyVectors(embeddingModel(), EMBEDDING_DIM);
  const dash = dashscopeConfigured();
  const searchKeys = ["BOCHA", "TAVILY", "SERPER"].filter((name) => Boolean(process.env[`${name}_API_KEY`]?.trim()));
  // 账号系统单独探测，数据库暂时不可用不影响其余能力的健康状态输出。
  const auth = await authHealth();

  return NextResponse.json({
    status: "ok",
    revision: process.env.SMART_AI_REVISION?.trim() || null,
    mode: "standalone",
    storage: "sqlite",
    modelConfigured,
    modelProvider: provider,
    modelProviderLabel: providerLabel(provider),
    documentParsing: true,
    ocrEnabled: true,
    policyCount: listPolicies().length,
    auth,
    // 部署自检位：vision 为 "ocr-only" 说明 DashScope 没配进容器。
    capabilities: {
      vision: visionExtractEnabled() ? "dashscope" : "ocr-only",
      chat: provider,
      webVerify: webVerifyEnabled(),
      rerank: dash && process.env.RAG_RERANK_ENABLED !== "false" ? "on" : "off",
      vectorSearch: !dash ? "off" : process.env.RAG_VECTOR_ENABLED === "false" ? "off" : vectorCount ? "indexed" : "missing-index",
      vectorCount,
      webSearchKeys: searchKeys,
      searchProvider: process.env.WEB_SEARCH_DISABLED === "true" ? "off" : process.env.WEB_SEARCH_PROVIDER?.trim() || "auto",
    },
  }, { headers: { "Cache-Control": "no-store" } });
}
