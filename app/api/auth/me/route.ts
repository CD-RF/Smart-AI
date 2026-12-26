import { NextResponse } from "next/server";
import { authErrorResponse, NO_STORE_HEADERS } from "@/lib/auth/http";
import { readAuthToken, resolveAuthSession } from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const session = await resolveAuthSession(readAuthToken(request));
    return NextResponse.json({ ok: true, user: session?.user ?? null }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return authErrorResponse(error);
  }
}
