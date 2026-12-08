import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit";
import { invalidatePaymentLedger } from "@/lib/trade/copilot/paymentsContext";
import { OverrideError, savePaymentOverride } from "@/lib/trade/dealOverrideStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { entryId, po, by, note? }              the payment belongs to this PO
 *      { entryId, notPayment: true, by, note? } not a payment for any deal
 *      { entryId, reset: true, by }             back to what the Payment Reader read
 */
export async function POST(request: Request) {
  const limited = checkRateLimit(request, "payment-match", 30, 60_000);
  if (limited) return limited;
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  try {
    // The deal page checks the PO is in the book before sending (it holds every deal; the server
    // would have to load the whole book for it).
    const override = await savePaymentOverride(body);
    invalidatePaymentLedger();
    return NextResponse.json({ ok: true, override }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof OverrideError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not save" }, { status: 500 });
  }
}
