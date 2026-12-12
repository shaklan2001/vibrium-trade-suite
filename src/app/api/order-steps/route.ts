import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit";
import { addDealNote } from "@/lib/mail/dealRecords";
import { getMailStore } from "@/lib/mail/store";
import { getCopilotBook, invalidateCopilotBook } from "@/lib/trade/copilot/book";
import { OverrideError } from "@/lib/trade/dealOverrideStore";
import { BONES } from "@/lib/trade/orderFishbone";
import { loadStepRecords, saveStepRecord } from "@/lib/trade/orderStepStore";
import { teamMailByDeal } from "@/lib/trade/people/peopleStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/** processed_deals id: the page sends deal.mailboxSourceId; a deal id ("mb-…") is looked up. */
async function rowIdFor(ref: string): Promise<string | null> {
  if (!ref) return null;
  if (/^[a-z_]+:\S/i.test(ref) && !ref.startsWith("mb-")) return ref;
  const deal = (await getCopilotBook()).byId.get(ref);
  return deal?.mailboxSourceId ?? null;
}

/**
 * GET: every stage confirmed by hand, by order then stage.
 * GET ?mail=1&deal=<row id>: the team's part in that order's mail ([date, sender, To]), to say who handled
 * each stage (without deal: every order's, about 1 MB).
 */
export async function GET(request: Request) {
  const limited = checkRateLimit(request, "order-steps", 60, 60_000);
  if (limited) return limited;
  if (new URL(request.url).searchParams.get("mail") === "1") {
    try {
      const deal = (new URL(request.url).searchParams.get("deal") || "").slice(0, 400);
      const all = await teamMailByDeal();
      return NextResponse.json({ mail: deal ? { [deal]: all[deal] || [] } : all }, { headers: NO_STORE });
    } catch (err) {
      console.warn("[order-steps] team mail unavailable", err instanceof Error ? err.message : err);
      return NextResponse.json({ mail: {} }, { headers: NO_STORE });
    }
  }
  try {
    return NextResponse.json({ records: await loadStepRecords() }, { headers: NO_STORE });
  } catch (err) {
    console.warn("[order-steps] unavailable", err instanceof Error ? err.message : err);
    return NextResponse.json({ records: {} }, { headers: NO_STORE });
  }
}

/** POST { deal, stage, status: "done" | "not_needed", date?, by, note? } | { deal, stage, clear: true, by } */
export async function POST(request: Request) {
  const limited = checkRateLimit(request, "order-steps-save", 30, 60_000);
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
    if (!rowId) return NextResponse.json({ error: "Order not found" }, { status: 404 });
    const record = await saveStepRecord(rowId, body);
    // A team note, so Copilot and the reply drafts know the stage was confirmed by hand.
    const label = BONES.find((b) => b.key === body.stage)?.label || String(body.stage);
    const by = typeof body.by === "string" ? body.by : "team";
    const text = record
      ? `${label} ${record.status === "done" ? `confirmed done on ${record.date}` : "marked not needed"} by hand${record.note ? `: ${record.note}` : ""}`
      : `${label}: confirmation taken back`;
    await addDealNote(getMailStore(), { dealKey: rowId, author: by, text }).catch(() => undefined);
    invalidateCopilotBook();
    return NextResponse.json({ ok: true, deal: rowId, record }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof OverrideError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not save" }, { status: 500 });
  }
}
