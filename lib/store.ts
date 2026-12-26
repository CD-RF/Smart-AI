import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import type { PolicyEvidence, VerificationVerdict } from "@/lib/rag/types";
import type { Guidance } from "@/lib/ai/guidance";
import { seedPolicies } from "@/lib/policies/seed";
import { fetchedPolicies } from "@/lib/policies/seed-fetched";

export type VerificationRow = {
  taskId: string;
  policyId: string;
  claim: string;
  verdict: VerificationVerdict;
  confidence: number;
  provider: string | null;
  note: string;
  sources: Array<{ title: string; url: string; snippet: string; retrievedAt: string }>;
  checkedAt: string;
};

export type PolicyDraft = {
  id: string;
  policyId: string | null;
  title: string;
  serviceType: string;
  region: string;
  quote: string;
  sourceUrl: string;
  claim: string | null;
  verdict: VerificationVerdict;
  confidence: number;
  status: "pending" | "adopted" | "rejected";
  createdAt: string;
  reviewedAt: string | null;
};

export type StoredTask = {
  id: string;
  owner: string | null;
  message: string;
  serviceType: string;
  title: string;
  status: string;
  riskLevel: string;
  missingFields: string[];
  knownFacts: string[];
  evidence: PolicyEvidence[];
  plan: string[];
  createdAt: string;
  userConfirmed: boolean;
  /** 用户逐条勾选过的提示，用于生成《办理前自查告知书》。 */
  acknowledgedRisks: string[];
  confirmedAt: string | null;
  region: string | null;
  year: string | null;
  analysisSource: "deepseek" | "dashscope" | "rules";
  aiSummary: string | null;
  guidance: Guidance | null;
  agentTrace: string | null;
};

type DbGlobal = typeof globalThis & { smartAiDb?: DatabaseSync };
const globalForDb = globalThis as DbGlobal;

function databasePath() {
  return process.env.SMART_AI_DB_PATH?.trim() || path.join(process.cwd(), ".data", "smart-ai.sqlite");
}

function migrate(db: DatabaseSync) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      owner TEXT,
      message TEXT NOT NULL,
      service_type TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      risk_level TEXT NOT NULL,
      missing_fields TEXT NOT NULL,
      known_facts TEXT NOT NULL,
      evidence TEXT NOT NULL,
      plan TEXT NOT NULL,
      created_at TEXT NOT NULL,
      user_confirmed INTEGER NOT NULL DEFAULT 0,
      region TEXT,
      year TEXT,
      analysis_source TEXT NOT NULL DEFAULT 'rules',
      ai_summary TEXT,
      guidance TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_tasks_owner ON tasks(owner);
    CREATE INDEX IF NOT EXISTS idx_tasks_created_at ON tasks(created_at);
    CREATE TABLE IF NOT EXISTS policies (
      policy_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      service_type TEXT NOT NULL,
      region TEXT,
      effective_at TEXT,
      expired_at TEXT,
      quote TEXT NOT NULL,
      source_url TEXT NOT NULL,
      section TEXT,
      relevance REAL NOT NULL DEFAULT 1,
      applicability_reason TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_policies_lookup ON policies(service_type, region, effective_at, expired_at);
    CREATE TABLE IF NOT EXISTS audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      risk_level TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_task ON audit_events(task_id);
    CREATE TABLE IF NOT EXISTS verifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      policy_id TEXT NOT NULL,
      claim TEXT NOT NULL,
      verdict TEXT NOT NULL,
      confidence REAL NOT NULL,
      provider TEXT,
      note TEXT NOT NULL,
      sources TEXT NOT NULL,
      checked_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_verifications_task ON verifications(task_id);
    CREATE TABLE IF NOT EXISTS policy_drafts (
      id TEXT PRIMARY KEY,
      policy_id TEXT,
      title TEXT NOT NULL,
      service_type TEXT NOT NULL,
      region TEXT NOT NULL,
      quote TEXT NOT NULL,
      source_url TEXT NOT NULL,
      claim TEXT,
      verdict TEXT NOT NULL,
      confidence REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      reviewed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_policy_drafts_status ON policy_drafts(status, created_at);
    CREATE TABLE IF NOT EXISTS policy_vectors (
      policy_id TEXT PRIMARY KEY,
      vector TEXT NOT NULL,
      model TEXT,
      dim INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS quota_counters (
      key TEXT PRIMARY KEY,
      hits INTEGER NOT NULL,
      window_start INTEGER NOT NULL
    );
  `);

  // 旧库升级：已有 .data/smart-ai.sqlite 里没有 guidance 列，按需补列，不动历史数据。
  const addColumn = (table: string, column: string, definition: string) => {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: unknown }>;
    if (!columns.some((item) => String(item.name) === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };
  addColumn("tasks", "guidance", "TEXT");
  addColumn("tasks", "agent_trace", "TEXT");
  addColumn("tasks", "acknowledged_risks", "TEXT");
  addColumn("tasks", "confirmed_at", "TEXT");
  addColumn("audit_events", "detail", "TEXT");
  addColumn("policies", "last_verified_at", "TEXT");
  addColumn("policies", "verify_status", "TEXT");
  addColumn("policies", "official_domain", "TEXT");

  db.exec(`
    CREATE TRIGGER IF NOT EXISTS invalidate_policy_embedding AFTER UPDATE OF title, quote, section, region ON policies
    WHEN OLD.title IS NOT NEW.title OR OLD.quote IS NOT NEW.quote OR OLD.section IS NOT NEW.section OR OLD.region IS NOT NEW.region
    BEGIN DELETE FROM policy_vectors WHERE policy_id = OLD.policy_id; END;
    CREATE TRIGGER IF NOT EXISTS remove_policy_embedding AFTER DELETE ON policies
    BEGIN DELETE FROM policy_vectors WHERE policy_id = OLD.policy_id; END;
  `);

  // 内置条目按 policy_id 增量入库：新增条目自动补齐，已有条目（含管理员改动）不会被覆盖。
  const insert = db.prepare(`
    INSERT OR IGNORE INTO policies (policy_id, title, service_type, region, effective_at, expired_at, quote, source_url, section, relevance, applicability_reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  db.exec("BEGIN");
  try {
    for (const policy of [...seedPolicies, ...fetchedPolicies]) {
      insert.run(
        policy.policyId,
        policy.title,
        policy.serviceType,
        policy.region,
        policy.effectiveAt,
        policy.expiredAt,
        policy.quote,
        policy.sourceUrl,
        policy.section ?? null,
        policy.relevance,
        policy.applicabilityReason,
      );
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function getDb(): DatabaseSync {
  if (globalForDb.smartAiDb) return globalForDb.smartAiDb;
  const file = databasePath();
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  migrate(db);
  globalForDb.smartAiDb = db;
  return db;
}

function parseJson<T>(value: string | null, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function rowToTask(row: Record<string, unknown>): StoredTask {
  return {
    id: String(row.id),
    owner: row.owner ? String(row.owner) : null,
    message: String(row.message),
    serviceType: String(row.service_type),
    title: String(row.title),
    status: String(row.status),
    riskLevel: String(row.risk_level),
    missingFields: parseJson<string[]>(String(row.missing_fields), []),
    knownFacts: parseJson<string[]>(String(row.known_facts), []),
    evidence: parseJson<PolicyEvidence[]>(String(row.evidence), []),
    plan: parseJson<string[]>(String(row.plan), []),
    createdAt: String(row.created_at),
    userConfirmed: Number(row.user_confirmed) === 1,
    acknowledgedRisks: parseJson<string[]>(row.acknowledged_risks ? String(row.acknowledged_risks) : null, []),
    confirmedAt: row.confirmed_at ? String(row.confirmed_at) : null,
    region: row.region ? String(row.region) : null,
    year: row.year ? String(row.year) : null,
    analysisSource: row.analysis_source === "dashscope"
      ? "dashscope"
      : row.analysis_source === "deepseek"
        ? "deepseek"
        : "rules",
    aiSummary: row.ai_summary ? String(row.ai_summary) : null,
    guidance: parseJson<Guidance | null>(row.guidance ? String(row.guidance) : null, null),
    agentTrace: row.agent_trace ? String(row.agent_trace) : null,
  };
}

export function saveTask(task: StoredTask) {
  getDb().prepare(`
    INSERT INTO tasks (id, owner, message, service_type, title, status, risk_level, missing_fields, known_facts, evidence, plan, created_at, user_confirmed, acknowledged_risks, confirmed_at, region, year, analysis_source, ai_summary, guidance, agent_trace)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      owner=excluded.owner, message=excluded.message, service_type=excluded.service_type,
      title=excluded.title, status=excluded.status, risk_level=excluded.risk_level,
      missing_fields=excluded.missing_fields, known_facts=excluded.known_facts,
      evidence=excluded.evidence, plan=excluded.plan, user_confirmed=excluded.user_confirmed,
      acknowledged_risks=excluded.acknowledged_risks, confirmed_at=excluded.confirmed_at,
      region=excluded.region, year=excluded.year, analysis_source=excluded.analysis_source,
      ai_summary=excluded.ai_summary, guidance=excluded.guidance, created_at=excluded.created_at,
      agent_trace=excluded.agent_trace
  `).run(
    task.id,
    task.owner,
    task.message,
    task.serviceType,
    task.title,
    task.status,
    task.riskLevel,
    JSON.stringify(task.missingFields),
    JSON.stringify(task.knownFacts),
    JSON.stringify(task.evidence),
    JSON.stringify(task.plan),
    task.createdAt,
    task.userConfirmed ? 1 : 0,
    JSON.stringify(task.acknowledgedRisks ?? []),
    task.confirmedAt,
    task.region,
    task.year,
    task.analysisSource,
    task.aiSummary,
    task.guidance ? JSON.stringify(task.guidance) : null,
    task.agentTrace,
  );
  return task;
}

export function findTask(id: string): StoredTask | undefined {
  const row = getDb().prepare("SELECT * FROM tasks WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  return row ? rowToTask(row) : undefined;
}

export function deleteTask(id: string) {
  getDb().prepare("DELETE FROM tasks WHERE id = ?").run(id);
}

export function purgeExpiredTasks() {
  const cutoff = new Date(Date.now() - 86400000).toISOString();
  const db = getDb();
  db.prepare("DELETE FROM tasks WHERE created_at < ?").run(cutoff);
  // 核验记录随任务一起过期，避免表无限增长。
  db.prepare("DELETE FROM verifications WHERE task_id NOT IN (SELECT id FROM tasks)").run();
}

export function listPolicies(): PolicyEvidence[] {
  const rows = getDb().prepare("SELECT * FROM policies ORDER BY service_type, region, effective_at DESC").all() as Record<string, unknown>[];
  return rows.map((row) => ({
    policyId: String(row.policy_id),
    title: String(row.title),
    serviceType: String(row.service_type),
    region: row.region ? String(row.region) : null,
    effectiveAt: row.effective_at ? String(row.effective_at) : null,
    expiredAt: row.expired_at ? String(row.expired_at) : null,
    quote: String(row.quote),
    sourceUrl: String(row.source_url),
    section: row.section ? String(row.section) : undefined,
    relevance: Number(row.relevance) || 1,
    applicabilityReason: String(row.applicability_reason),
    origin: "local" as const,
  }));
}

export function savePolicy(policy: PolicyEvidence) {
  getDb().prepare(`
    INSERT INTO policies (policy_id, title, service_type, region, effective_at, expired_at, quote, source_url, section, relevance, applicability_reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(policy_id) DO UPDATE SET
      title=excluded.title, service_type=excluded.service_type, region=excluded.region,
      effective_at=excluded.effective_at, expired_at=excluded.expired_at, quote=excluded.quote,
      source_url=excluded.source_url, section=excluded.section, relevance=excluded.relevance,
      applicability_reason=excluded.applicability_reason
  `).run(
    policy.policyId,
    policy.title,
    policy.serviceType,
    policy.region,
    policy.effectiveAt,
    policy.expiredAt,
    policy.quote,
    policy.sourceUrl,
    policy.section ?? null,
    policy.relevance,
    policy.applicabilityReason,
  );
  invalidateVectorIndex();
  return policy;
}

export function deletePolicy(id: string) {
  invalidateVectorIndex();
  return getDb().prepare("DELETE FROM policies WHERE policy_id = ?").run(id).changes > 0;
}

export function recordAuditRow(taskId: string, eventType: string, riskLevel: string | null, createdAt: string, detail: string | null = null) {
  getDb().prepare("INSERT INTO audit_events (task_id, event_type, risk_level, created_at, detail) VALUES (?, ?, ?, ?, ?)")
    .run(taskId, eventType, riskLevel, createdAt, detail);
}

export function listAuditRows(taskId: string) {
  return getDb().prepare("SELECT task_id, event_type, risk_level, created_at, detail FROM audit_events WHERE task_id = ? ORDER BY id ASC")
    .all(taskId) as Array<{ task_id: string; event_type: string; risk_level: string | null; created_at: string; detail: string | null }>;
}

/**
 * 核验记录：只存结论与官方原文出处，不存用户原话，
 * 便于答辩时逐条追溯“哪条结论在什么时候被哪一页官网核验过”。
 */
export function recordVerificationRow(row: VerificationRow) {
  getDb().prepare(`
    INSERT INTO verifications (task_id, policy_id, claim, verdict, confidence, provider, note, sources, checked_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    row.taskId,
    row.policyId,
    row.claim.slice(0, 500),
    row.verdict,
    row.confidence,
    row.provider,
    row.note.slice(0, 500),
    JSON.stringify(row.sources.slice(0, 3)),
    row.checkedAt,
  );
}

export function listVerificationRows(taskId: string): VerificationRow[] {
  const rows = getDb().prepare("SELECT * FROM verifications WHERE task_id = ? ORDER BY id ASC").all(taskId) as Record<string, unknown>[];
  return rows.map((row) => ({
    taskId: String(row.task_id),
    policyId: String(row.policy_id),
    claim: String(row.claim),
    verdict: String(row.verdict) as VerificationVerdict,
    confidence: Number(row.confidence) || 0,
    provider: row.provider ? String(row.provider) : null,
    note: String(row.note),
    sources: parseJson<VerificationRow["sources"]>(String(row.sources), []),
    checkedAt: String(row.checked_at),
  }));
}

export function findPendingDraft(sourceUrl: string, region: string, serviceType: string): PolicyDraft | undefined {
  const row = getDb().prepare(
    "SELECT * FROM policy_drafts WHERE source_url = ? AND region = ? AND service_type = ? AND status = 'pending' LIMIT 1",
  ).get(sourceUrl, region, serviceType) as Record<string, unknown> | undefined;
  return row ? rowToDraft(row) : undefined;
}

function rowToDraft(row: Record<string, unknown>): PolicyDraft {
  return {
    id: String(row.id),
    policyId: row.policy_id ? String(row.policy_id) : null,
    title: String(row.title),
    serviceType: String(row.service_type),
    region: String(row.region),
    quote: String(row.quote),
    sourceUrl: String(row.source_url),
    claim: row.claim ? String(row.claim) : null,
    verdict: String(row.verdict) as VerificationVerdict,
    confidence: Number(row.confidence) || 0,
    status: String(row.status) as PolicyDraft["status"],
    createdAt: String(row.created_at),
    reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
  };
}

/** 联网核验命中的官方原文先落草稿，人工审核后才进政策库（L3 回流闭环）。 */
export function savePolicyDraft(draft: Omit<PolicyDraft, "status" | "reviewedAt">): PolicyDraft {
  const existing = findPendingDraft(draft.sourceUrl, draft.region, draft.serviceType);
  if (existing) return existing;
  getDb().prepare(`
    INSERT INTO policy_drafts (id, policy_id, title, service_type, region, quote, source_url, claim, verdict, confidence, status, created_at, reviewed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL)
  `).run(
    draft.id,
    draft.policyId,
    draft.title.slice(0, 200),
    draft.serviceType,
    draft.region,
    draft.quote.slice(0, 2000),
    draft.sourceUrl,
    draft.claim ? draft.claim.slice(0, 500) : null,
    draft.verdict,
    draft.confidence,
    draft.createdAt,
  );
  return { ...draft, status: "pending", reviewedAt: null };
}

export function listPolicyDrafts(status: PolicyDraft["status"] | "all" = "pending"): PolicyDraft[] {
  const rows = status === "all"
    ? getDb().prepare("SELECT * FROM policy_drafts ORDER BY created_at DESC").all() as Record<string, unknown>[]
    : getDb().prepare("SELECT * FROM policy_drafts WHERE status = ? ORDER BY created_at DESC").all(status) as Record<string, unknown>[];
  return rows.map(rowToDraft);
}

export function getPolicyDraft(id: string): PolicyDraft | undefined {
  const row = getDb().prepare("SELECT * FROM policy_drafts WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  return row ? rowToDraft(row) : undefined;
}

export function reviewPolicyDraft(id: string, status: "adopted" | "rejected"): PolicyDraft | undefined {
  getDb().prepare("UPDATE policy_drafts SET status = ?, reviewed_at = ? WHERE id = ? AND status = 'pending'")
    .run(status, new Date().toISOString(), id);
  return getPolicyDraft(id);
}

/** 采纳草稿后同步标记本地条目的核验时间，证据面板据此显示“已核验”。 */
export function markPolicyVerified(policyId: string, status: VerificationVerdict, domain: string | null, checkedAt: string) {
  getDb().prepare("UPDATE policies SET last_verified_at = ?, verify_status = ?, official_domain = ? WHERE policy_id = ?")
    .run(checkedAt, status, domain, policyId);
}

export function invalidateVectorIndex() {
  delete (globalThis as { smartAiVectorIndex?: unknown }).smartAiVectorIndex;
}

export function savePolicyVector(policyId: string, vector: number[], model: string) {
  getDb().prepare(`
    INSERT INTO policy_vectors (policy_id, vector, model, dim, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(policy_id) DO UPDATE SET
      vector=excluded.vector, model=excluded.model, dim=excluded.dim, updated_at=excluded.updated_at
  `).run(policyId, JSON.stringify(vector), model, vector.length, new Date().toISOString());
  invalidateVectorIndex();
}

export function listPolicyVectors(model?: string, dim?: number): Array<{ policyId: string; vector: number[] }> {
  const rows = getDb().prepare("SELECT policy_id, vector FROM policy_vectors WHERE (? IS NULL OR model = ?) AND (? IS NULL OR dim = ?)").all(model ?? null, model ?? null, dim ?? null, dim ?? null) as Array<Record<string, unknown>>;
  const out: Array<{ policyId: string; vector: number[] }> = [];
  for (const row of rows) {
    const vector = parseJson<number[]>(String(row.vector), []);
    if (Array.isArray(vector) && vector.length > 0 && (!dim || vector.length === dim) && vector.every(Number.isFinite)) out.push({ policyId: String(row.policy_id), vector });
  }
  return out;
}

export function countPolicyVectors(model?: string, dim?: number): number {
  const row = getDb().prepare("SELECT COUNT(*) AS n FROM policy_vectors WHERE (? IS NULL OR model = ?) AND (? IS NULL OR dim = ?)").get(model ?? null, model ?? null, dim ?? null, dim ?? null) as { n?: unknown } | undefined;
  return Number(row?.n) || 0;
}
