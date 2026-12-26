// Unit tests must never consume the machine's real model credentials, search quota or task database.
process.env.SMART_AI_DB_PATH = ":memory:";
for (const name of ["DEEPSEEK_API_KEY", "DEEPSEEK_BASE_URL", "DASHSCOPE_API_KEY", "BOCHA_API_KEY", "TAVILY_API_KEY", "SERPER_API_KEY"]) {
  delete process.env[name];
}
