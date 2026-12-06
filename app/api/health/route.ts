import { NextResponse } from "next/server";
import { countPolicyVectors, listPolicies } from "@/lib/store";
import { deepseekConfigured } from "@/lib/ai/deepseek";
import { dashscopeConfigured } from "@/lib/ai/dashscope";

export const dynamic = "force-dynamic";

/**
 * 健康检查同时充当“部署自检”：部署完成后打开 /api/health，
 * 就能看出哪个模型通道真的生效了，不必去翻容器日志。
 * 只暴露开关状态与数量，不暴露任何 Key。
 */
export function GET() {
  const modelConfigured = deepseekConfigured();
  const dash = dashscopeConfigured();
  const searchKeys = ["BOCHA", "TAVILY", "SERPER"].filter((name) => Boolean(process.env[`${name}_API_KEY`]?.trim()));

  return NextResponse.json({
    status: "ok",
    mode: "standalone",
    storage: "sqlite",
    modelConfigured,
    modelProvider: modelConfigured ? "deepseek" : "rules",
    documentParsing: true,
    ocrEnabled: true,
    policyCount: listPolicies().length,
    // 部署自检位：vision 为 "ocr-only" 说明 DashScope 没配进容器。
    capabilities: {
      vision: dash ? "dashscope" : "ocr-only",
      rerank: dash && process.env.RAG_RERANK_ENABLED !== "false" ? "on" : "off",
      vectorSearch: !dash ? "off" : process.env.RAG_VECTOR_ENABLED === "false" ? "off" : "on-if-indexed",
      vectorCount: countPolicyVectors(),
      webSearchKeys: searchKeys,
      searchProvider: process.env.WEB_SEARCH_PROVIDER?.trim() || "auto",
    },
  }, { headers: { "Cache-Control": "no-store" } });
}
