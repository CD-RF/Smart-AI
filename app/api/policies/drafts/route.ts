import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getPolicyDraft, listPolicyDrafts, markPolicyVerified, reviewPolicyDraft, savePolicy } from "@/lib/store";
import { findPolicyById } from "@/lib/rag/retriever";

export const dynamic = "force-dynamic";

/**
 * 联网核验回流：核验命中的官方原文先落草稿，人工审核后才进政策库。
 * 读开放（草稿本身就是公开政策原文），写必须带 ADMIN_TOKEN，与政策库写接口同一套口令。
 */
function writeGuard(request: Request): NextResponse | null {
  const expected = process.env.ADMIN_TOKEN?.trim();
  if (!expected) {
    return NextResponse.json(
      { error: "POLICY_READONLY", message: "政策库默认只读，如需审核核验草稿请在服务端配置 ADMIN_TOKEN。" },
      { status: 403 },
    );
  }
  if (request.headers.get("x-admin-token") !== expected) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return null;
}

export async function GET(request: Request) {
  const status = new URL(request.url).searchParams.get("status");
  const scope = status === "all" || status === "adopted" || status === "rejected" ? status : "pending";
  return NextResponse.json({ drafts: listPolicyDrafts(scope) }, { headers: { "Cache-Control": "no-store" } });
}

const reviewSchema = z.object({
  id: z.string().trim().min(4).max(120),
  action: z.enum(["adopt", "reject"]),
});

export async function POST(request: Request) {
  const denied = writeGuard(request);
  if (denied) return denied;
  const body: unknown = await request.json().catch(() => null);
  const parsed = reviewSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "INVALID_DRAFT_REVIEW" }, { status: 400 });

  const draft = getPolicyDraft(parsed.data.id);
  if (!draft) return NextResponse.json({ error: "DRAFT_NOT_FOUND" }, { status: 404 });
  if (draft.status !== "pending") return NextResponse.json({ error: "DRAFT_REVIEWED", draft }, { status: 409 });

  if (parsed.data.action === "reject") {
    return NextResponse.json({ draft: reviewPolicyDraft(draft.id, "rejected"), message: "已丢弃该核验草稿。" });
  }

  const existing = draft.policyId ? findPolicyById(draft.policyId) : undefined;
  const policyId = existing?.policyId ?? `policy_${randomUUID()}`;
  const checkedAt = new Date().toISOString();
  savePolicy({
    policyId,
    title: existing?.title ?? draft.title,
    serviceType: draft.serviceType,
    region: draft.region,
    // 冲突草稿是“官网更新”，执行日就按入库日算；新建草稿同样以入库日为准。
    effectiveAt: checkedAt.slice(0, 10),
    expiredAt: null,
    quote: draft.quote,
    sourceUrl: draft.sourceUrl,
    section: existing?.section ?? "联网核验",
    relevance: existing?.relevance ?? 0.8,
    applicabilityReason: existing?.applicabilityReason ?? "来自官方网站原文核验，经人工审核后入库；地方口径仍以经办机构答复为准。",
    origin: "local",
  });
  let host: string | null = null;
  try {
    host = new URL(draft.sourceUrl).hostname;
  } catch {
    host = null;
  }
  markPolicyVerified(policyId, draft.verdict, host, checkedAt);
  return NextResponse.json({
    draft: reviewPolicyDraft(draft.id, "adopted"),
    policyId,
    message: existing ? "已用官网原文更新该条目。" : "已作为新条目入库。",
  });
}
