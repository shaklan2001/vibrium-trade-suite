import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit";
import { jsonError, NO_STORE } from "@/lib/mail/api";
import { getCopilotBook } from "@/lib/trade/copilot/book";
import { CheckError, containerChecksForDeal, reviewCheck } from "@/lib/trade/containerChecks";
import { findDealByRef } from "@/lib/trade/dealLink";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function dealOf(ref: string) {
  const book = await getCopilotBook();
  return book.byId.get(ref) || findDealByRef(book.deals, ref) || null;
}

/** GET /api/checks/containers?deal=<id or short key> → { checks }: container & CBM findings with their reviews. */
export async function GET(req: Request) {
  const limited = checkRateLimit(req, "container-checks", 60, 60_000);
  if (limited) return limited;
  const ref = (new URL(req.url).searchParams.get("deal") || "").slice(0, 300);
  if (!ref) return jsonError("deal is required", 400);
  try {
    const deal = await dealOf(ref);
    if (!deal) return NextResponse.json({ checks: [] }, { headers: NO_STORE });
    return NextResponse.json({ checks: await containerChecksForDeal(deal) }, { headers: NO_STORE });
  } catch (err) {
    console.error("[checks/containers] failed", err);
    return jsonError(err, 502);
  }
}

/**
 * POST /api/checks/containers
 *   { deal, flagId, action: "escalate", to, note?, by } | { …, action: "ok", note?, by }
 *   { deal, flagId, action: "correct", corrected, note?, by } | { deal, flagId, action: "reopen" }
 * → { review }
 */
export async function POST(req: Request) {
  const limited = checkRateLimit(req, "container-checks-write", 30, 60_000);
  if (limited) return limited;
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const deal = typeof body.deal === "string" ? await dealOf(body.deal.slice(0, 300)) : null;
    if (!deal) return jsonError("That deal was not found.", 404);
    return NextResponse.json({ review: await reviewCheck(deal, body) }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof CheckError) return NextResponse.json({ error: err.message }, { status: err.status, headers: NO_STORE });
    console.error("[checks/containers] write failed", err);
    return jsonError(err, 502);
  }
}
