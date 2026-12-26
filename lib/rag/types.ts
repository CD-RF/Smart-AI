/** 核验结论：官网原文与本地条目一致 / 冲突 / 无法核验（不等于冲突）。 */
export type VerificationVerdict = "consistent" | "conflicting" | "unverified";

export type VerificationSource = {
  title: string;
  url: string;
  snippet: string;
  retrievedAt: string;
};

export type PolicyVerification = {
  claim: string;
  verdict: VerificationVerdict;
  confidence: number;
  provider: string | null;
  note: string;
  checkedAt: string;
  sources: VerificationSource[];
};

export type PolicyEvidence = {
  policyId: string;
  title: string;
  serviceType: string;
  region: string | null;
  effectiveAt: string | null;
  expiredAt: string | null;
  quote: string;
  sourceUrl: string;
  section?: string;
  relevance: number;
  applicabilityReason: string;
  /** local = 本地政策库；web_official = 联网核验命中的官方原文段落（权重低于本地条目）。 */
  origin?: "local" | "web_official";
  verification?: PolicyVerification | null;
};

export type PolicyFilters = {
  region?: string;
  serviceType?: string;
  asOf?: Date;
};

export type PolicyCoverage = {
  region: string | null;
  serviceType: string;
  localCount: number;
  nationalCount: number;
  /** 本地库是否收录该地区该事项的专门条目；false 时按条件触发联网核验。 */
  covered: boolean;
  /** 本地条目普遍缺失、只能靠当地公告确认的要害项。 */
  gaps: string[];
};

export type PolicySearchResult = {
  items: PolicyEvidence[];
  coverage: PolicyCoverage;
  matchedKeywords: string[];
  retrieval: { vector: boolean; rerank: boolean; indexSize: number };
};

export type RetrievalMode = "keyword" | "vector" | "rerank";
