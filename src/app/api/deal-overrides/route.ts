import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit";
import { addDealNote } from "@/lib/mail/dealRecords";
import { getMailStore } from "@/lib/mail/store";
import { getCopilotBook, invalidateCopilotBook } from "@/lib/trade/copilot/book";
import { invalidatePaymentLedger } from "@/lib/trade/copilot/paymentsContext";
import { dealOverrideFor, OverrideError, saveDealOverride } from "@/lib/trade/dealOverrideStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The processed_deals id to store under. The deal page sends it (deal.mailboxSourceId, e.g. "po:9086");
 * a deal id ("mb-…") is looked up in the book, which is slower on a cold start.
 */
async function rowIdFor(ref: string): Promise<string | null> {
  if (!ref) return null;
  if (/^[a-z_]+:\S/i.test(ref) && !ref.startsWith("mb-")) return ref;
  const deal = (await getCopilotBook()).byId.get(ref);
  return deal?.mailboxSourceId ?? null;
}

/** GET ?deal=<deal id or row id>: what was set by hand on the deal, with its history. */
export async function GET(request: Request) {
  const ref = (new URL(request.url).searchParams.get("deal") || "").trim().slice(0, 400);
  const rowId = await rowIdFor(ref);
  if (!rowId) return NextResponse.json({ error: "Deal not found" }, { status: 404, headers: NO_STORE });
  return NextResponse.json({ override: await dealOverrideFor(rowId) }, { headers: NO_STORE });
}

/**
 * POST { deal, fields?: { poValue: 12000, … }, stage?: string | null, by, note?, clear?: true }
 * A field sent empty goes back to the value the agents read.
 */
export async function POST(request: Request) {
  const limited = checkRateLimit(request, "deal-fields-override", 30, 60_000);
  if (limited) return limited;
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const ref = typeof body.deal === "string" ? body.deal.trim().slice(0, 400) : "";
  try {
    const rowId = await rowIdFor(ref);
    if (!rowId) return NextResponse.json({ error: "Deal not found" }, { status: 404 });
    const override = await saveDealOverride(rowId, body);
    // A material change leaves a team note, so Copilot and the reply drafts know the figure was changed.
    const summary = typeof body.summary === "string" ? body.summary.replace(/\s+/g, " ").trim().slice(0, 300) : "";
    if (summary) {
      const by = typeof body.by === "string" ? body.by : "team";
      await addDealNote(getMailStore(), { dealKey: rowId, author: by, text: `Changed by hand: ${summary}` }).catch(() => undefined);
    }
    // Copilot answers, ledgers and payment schedules read the new figures.
    invalidateCopilotBook();
    invalidatePaymentLedger();
    return NextResponse.json({ ok: true, override }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof OverrideError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not save" }, { status: 500 });
  }
}
