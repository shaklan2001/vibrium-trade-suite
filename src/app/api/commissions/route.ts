import { NextResponse } from "next/server";
import { jsonError, NO_STORE } from "@/lib/mail/api";
import { isRdsProxyEnabled } from "@/lib/rdsProxy";
import { buildCommissionBook, readCommissionBook } from "@/lib/trade/commissionBook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Real commission per PO, read from the commission sheets and invoices in the mail.
 *   GET                 the stored book (built on first use)
 *   POST                read the mail again and store the book (free: no agent runs)
 * Signed-in users only (middleware).
 */
export async function GET() {
  try {
    const book = (await readCommissionBook()) || (isRdsProxyEnabled() ? await buildCommissionBook() : null);
    return NextResponse.json(book || { v: 1, entries: [], unread: [], threads: 0, filesRead: 0, builtAt: null }, { headers: NO_STORE });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST() {
  if (!isRdsProxyEnabled()) return jsonError("Needs TRADE_SUITE_DB_MODE=rds-proxy", 501);
  try {
    return NextResponse.json(await buildCommissionBook(), { headers: NO_STORE });
  } catch (err) {
    return jsonError(err);
  }
}
