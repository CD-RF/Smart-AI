#!/usr/bin/env node
/**
 * Smart AI · 政策知识 MCP Server（stdio）
 *
 * 把「本地政策库检索」这一层能力按 MCP 协议暴露出去，
 * 任何支持 MCP 的客户端（Claude Desktop、Cursor、自研 Agent）都能直接复用，
 * 不必重复搭建政务政策语料与地区/年度过滤逻辑。
 *
 * 传输：stdio，newline-delimited JSON-RPC 2.0。
 * 数据：只读直连 SQLite；仅显式开启学校检索时向博查发送白名单校名、主题和年份。
 */
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import readline from "node:readline";
import { inDate, regionMatches } from "../lib/rag/scope.mjs";
import { campusDomains, matchesSchoolHost } from "../lib/student-aid/domains.mjs";

const online = process.env.MCP_SCHOOL_SEARCH === "true" && process.env.WEB_SEARCH_DISABLED !== "true"
  && process.env.WEB_VERIFY_ENABLED !== "false" && Boolean(process.env.BOCHA_API_KEY?.trim());
const topics = ["学生资助", "校级奖学金", "助学金", "助学贷款", "学生医保", "无障碍服务", "护理补贴"];
let windowStart = Date.now();
let calls = 0;
function asOfDate(args) {
  if (args.serviceType !== undefined && !SERVICE_TYPES.includes(args.serviceType)) throw new Error("请指定支持的事项。");
  if (args.year !== undefined && !/^20\d{2}$/.test(String(args.year))) throw new Error("年度格式错误。");
  return args.year ? new Date(`${args.year}-12-31`) : new Date();
}

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DB_PATH = process.env.SMART_AI_DB_PATH?.trim() || path.join(PROJECT_ROOT, ".data", "smart-ai.sqlite");

const SERVICE_TYPES = ["medical_insurance", "student_aid", "elderly_disability_service"];

let db = null;

function openDb() {
  if (db) return db;
  if (!existsSync(DB_PATH)) {
    throw new Error(`政策库不存在：${DB_PATH}。请先在项目根目录运行 npm run dev 生成数据库。`);
  }
  db = new DatabaseSync(DB_PATH, { readOnly: true });
  return db;
}

function rowToPolicy(row) {
  return {
    policyId: row.policy_id,
    title: row.title,
    serviceType: row.service_type,
    region: row.region ?? "全国",
    section: row.section ?? "",
    effectiveAt: row.effective_at,
    expiredAt: row.expired_at,
    quote: row.quote,
    sourceUrl: row.source_url,
    applicabilityReason: row.applicability_reason,
  };
}

function searchPolicies(args) {
  const query = String(args.query ?? "").trim();
  const region = String(args.region ?? "").trim();
  const serviceType = SERVICE_TYPES.includes(args.serviceType) ? args.serviceType : "";
  const limit = Math.min(Math.max(Number(args.limit) || 5, 1), 10);
  const asOf = asOfDate(args);
  const tokens = query.split(/[\s,，、；;]+/).filter((token) => token.length >= 2).slice(0, 8);

  const rows = openDb().prepare("SELECT * FROM policies").all().filter((row) =>
    (!serviceType || row.service_type === serviceType) && inDate(rowToPolicy(row), asOf) && (row.region === "全国" || regionMatches(row.region, region)),
  );

  const scored = rows
    .map((row) => {
      const haystack = `${row.title}${row.quote}${row.section ?? ""}`;
      const hits = tokens.filter((token) => haystack.includes(token)).length;
      const local = regionMatches(row.region, region);
      const score = Number(row.relevance) * 0.7 + hits * 0.06 + (local ? 0.12 : row.region === "全国" ? 0.04 : 0);
      return { row, score, hits, local };
    })
    .filter((item) => item.hits > 0 || !tokens.length)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  return {
    hits: scored.map((item) => ({ ...rowToPolicy(item.row), relevance: Number(item.score.toFixed(2)), localHit: item.local })),
    coverage: {
      region: region || null,
      serviceType: serviceType || null,
      localCount: rows.filter((row) => regionMatches(row.region, region)).length,
      nationalCount: rows.filter((row) => row.region === "全国").length,
    },
    note: "结果来自本地只读政策库；地方标准仍需以当地经办机构公告为准。",
  };
}

function getPolicy(args) {
  const policyId = String(args.policyId ?? "").trim();
  const row = openDb().prepare("SELECT * FROM policies WHERE policy_id = ?").get(policyId);
  if (!row) throw new Error(`没有找到条目 ${policyId}`);
  return rowToPolicy(row);
}

function policyCoverage(args) {
  const region = String(args.region ?? "").trim();
  const serviceType = SERVICE_TYPES.includes(args.serviceType) ? args.serviceType : "";
  const asOf = asOfDate(args);
  const scoped = (serviceType
    ? openDb().prepare("SELECT * FROM policies WHERE service_type = ?").all(serviceType)
    : openDb().prepare("SELECT * FROM policies").all()).filter(row => inDate(rowToPolicy(row), asOf) && (row.region === "全国" || regionMatches(row.region, region)));
  return {
    region: region || null,
    serviceType: serviceType || null,
    total: scoped.length,
    localCount: scoped.filter((row) => regionMatches(row.region, region)).length,
    nationalCount: scoped.filter((row) => row.region === "全国").length,
    covered: scoped.some((row) => regionMatches(row.region, region)),
  };
}

async function schoolPolicySearch(args) {
  const school = String(args.school ?? "").trim().slice(0, 100);
  const topic = String(args.topic ?? "学生资助").trim().slice(0, 80);
  const year = /^\d{4}$/.test(String(args.year ?? "")) ? String(args.year) : "";
  if (!online) throw new Error("未启用学校联网检索。");
  if (!campusDomains.has(school) || !topics.includes(topic)) throw new Error("请选择名录中的学校和事项。");
  asOfDate(args);
  if (Date.now() - windowStart >= 60_000) { windowStart = Date.now(); calls = 0; }
  if (++calls > 10) throw new Error("查询过于频繁，请稍后再试。");
  const apiKey = String(process.env.BOCHA_API_KEY ?? "").trim();
  if (!apiKey) {
    return {
      school,
      results: [],
      note: "MCP 服务器未配置 BOCHA_API_KEY；请在宿主应用内启用官网检索，或由用户打开学校官网核对。",
    };
  }
  const response = await fetch("https://api.bochaai.com/v1/web-search", {
    method: "POST", signal: AbortSignal.timeout(6000), redirect: "error",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      query: `site:${campusDomains.get(school)} ${school} ${year} ${topic} 通知 管理办法`,
      count: 5,
      summary: true,
    }),
  });
  if (!response.ok) throw new Error(`官网搜索失败：HTTP ${response.status}`);
  const payload = await response.json();
  const rows = payload?.data?.webPages?.value;
  const results = Array.isArray(rows)
    ? rows.map((row) => ({
      title: String(row?.name ?? "").slice(0, 120),
      url: String(row?.url ?? "").slice(0, 500),

    })).filter(row => matchesSchoolHost(row.url, school) && !/名单|公示/.test(row.title)
      && row.title.includes(topic) && (!year || row.title.includes(year) || (!/20\d\d/.test(row.title) && /办法|规定|条例/.test(row.title)))).slice(0, 5)
    : [];
  return {
    school,
    results,
    note: "搜索结果仅作官网线索，不能替代学校正式通知或本地政策依据。",
  };
}

const TOOLS = [
  {
    name: "policy_search",
    description: "在 Smart AI 本地政策库中检索适用于某事项、地区、年度的政策条目，返回 policyId、摘要与来源。",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "检索词，空格分隔，例如：居民医保 缴费标准" },
        region: { type: "string", description: "办理地区，例如：河南省周口市" },
        serviceType: { type: "string", enum: SERVICE_TYPES },
        year: { type: "string", description: "四位年份，例如 2026" },
        limit: { type: "integer", minimum: 1, maximum: 10 },
      },
      required: ["query"],
    },
  },
  {
    name: "policy_get",
    description: "按 policyId 读取政策条目的完整摘要、适用地区、有效期与官方来源。",
    inputSchema: {
      type: "object",
      properties: { policyId: { type: "string" } },
      required: ["policyId"],
    },
  },
  {
    name: "policy_coverage",
    description: "查询本地政策库对某事项、某地区的覆盖情况，判断是否需要向当地经办机构核实。",
    inputSchema: {
      type: "object",
      properties: { region: { type: "string" }, serviceType: { type: "string", enum: SERVICE_TYPES } },
    },
  },
  {
    name: "school_policy_search",
    description: "搜索学校官网相关制度和通知，只返回公开线索，不能直接作为政策结论。",
    inputSchema: {
      type: "object",
      properties: {
        school: { type: "string", enum: [...campusDomains.keys()] },
        topic: { type: "string", enum: topics },
        year: { type: "string" },
      },
      required: ["school"],
    },
  },
];

function callTool(name, args) {
  if (name === "policy_search") return searchPolicies(args ?? {});
  if (name === "policy_get") return getPolicy(args ?? {});
  if (name === "policy_coverage") return policyCoverage(args ?? {});
  if (name === "school_policy_search") return schoolPolicySearch(args ?? {});
  throw new Error(`未知工具：${name}`);
}

function respond(id, result) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
}

function respondError(id, code, message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } })}\n`);
}

const rl = readline.createInterface({ input: process.stdin });

rl.on("line", async (line) => {
  const raw = line.trim();
  if (!raw) return;
  let message;
  try {
    message = JSON.parse(raw);
  } catch {
    return;
  }
  if (!message || typeof message !== "object" || message.id === undefined) return;
  const { id, method, params } = message;
  if (method === "initialize") {
    respond(id, {
      protocolVersion: "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: "smart-ai-policy", version: "1.0.0" },
    });
    return;
  }
  if (method === "tools/list") {
    respond(id, { tools: TOOLS.filter(tool => online || tool.name !== "school_policy_search") });
    return;
  }
  if (method === "tools/call") {
    try {
      const data = await callTool(params?.name, params?.arguments);
      respond(id, { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] });
    } catch (error) {
      respond(id, { content: [{ type: "text", text: error instanceof Error ? error.message : "调用失败" }], isError: true });
    }
    return;
  }
  if (method === "ping") {
    respond(id, {});
    return;
  }
  if (id !== undefined) respondError(id, -32601, `Method not found: ${method}`);
});
