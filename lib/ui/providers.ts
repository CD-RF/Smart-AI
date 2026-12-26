import type { ModelProvider } from "@/lib/ai/model-router";

export function providerLabel(provider: ModelProvider | string | undefined): string {
  if (provider === "deepseek") return "DeepSeek";
  if (provider === "dashscope") return "阿里云百炼";
  return "本地规则";
}
