/**
 * Reconcile bank lines (uploaded statements and HSBC credit / debit advices) with deals.
 *
 *   matched      the line was tied to a payment email at upload; that email is already in the ledger
 *   po_found     a PO was found (in the line or through a commission invoice); confirm to record it
 *   unmatched    nothing in the book names this payer; someone picks the deal
 *   recorded     someone confirmed the deal, or it was recorded automatically (autoRecordBankLines:
 *                one deal, the buyer paid, same currency, within what is owed): the payment is on
 *                the PO ledger, a team note is added and the team is notified (the same path as
 *                Copilot's off-mail updates)
 *   ignored      not a deal payment (a refund, an own-account transfer…) — older lines; new ones get a head
 *   expense      not a deal payment, put under an expense head (travel, salary, personal…), maybe charged to a deal
 *   to_tag       a non-trade line (salary, card, personal, vendors outside the book) still waiting for its head
 *
 * Recording reuses applyDealUpdate with channel "bank", so Undo in the Off-mail updates feed
 * or here takes the payment back and puts the line back to "needs a deal". Server only.
 */
import { createHash } from "node:crypto";
import { applyDealUpdate, bankPaymentDeal, dealsByReferences, DealUpdateError, searchDealsForUpdate, undoDealUpdate } from "@/lib/trade/copilot/dealUpdates";
import type { DealUpdateDealRef, DealUpdateRecord } from "@/lib/trade/dealUpdate";
import { getCopilotBook } from "@/lib/trade/copilot/book";
import { findDealByRef, shortDealHref } from "@/lib/trade/dealLink";
import type { Deal } from "@/types/trade";
import { isExpenseHead } from "./expenseHeads";
import type { PaymentSide } from "./payments";
import type { BankLineRecord, BankReconciliation } from "./statementJobs";
import { adviceFields } from "./statementJobs";
import { getMailStore, mailStoreConfigured, type MailRecord } from "./store";

export type BankLineStatus = "matched" | "po_found" | "unmatched" | "recorded" | "ignored" | "expense" | "to_tag";

export type BankLineView = BankLineRecord & {
  id: string;
  status: BankLineStatus;
  /** Deals this line probably belongs to (for po_found / unmatched). */
  suggestions: DealUpdateDealRef[];
};

const SIDES = new Set<PaymentSide>(["buyer", "factory", "freight", "commission", "other"]);
const LINE_ID = /^[a-f0-9]{24}$/;

/** Confirming the same line twice records it once: the update id comes from the line id. */
const updateIdOf = (lineId: string) => {
  const h = createHash("sha1").update(`bank-line:${lineId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};

function statusOf(d: BankLineRecord): BankLineStatus {
  if (d.reconciled?.status === "recorded") return "recorded";
  if (d.expense) return "expense";
  if (d.reconciled?.status === "ignored") return "ignored";
  if (d.trade === false) return "to_tag";
  if (d.emailId) return "matched";
  if (d.pos?.length) return "po_found";
  return "unmatched";
}

function viewOf(r: MailRecord): BankLineView {
  const d = r.data as unknown as BankLineRecord;
  // Lines stored before advices kept their payer / gross: read them from the particulars.
  const fields = d.party === undefined ? adviceFields(d.particulars || "") : { party: d.party ?? null, gross: d.gross ?? null, charges: d.charges ?? null };
  return { ...d, ...fields, pos: d.pos || [], id: r.id, status: statusOf(d), suggestions: [] };
}

/** Company-form, trade and place words that name nobody in particular ("Comercial", "Worldwide", "Mexico"). */
const GENERIC = new Set(
  "sa de cv rl srl sas ltd limited llc inc corp corporation co company pvt private plc gmbh bv ag spa sl the and of comercial commercial comercializadora trading traders trade international internacional worldwide global group industries industrial enterprises exports export imports import overseas services logistics holdings mexico mexicana usa america india indian china hong kong uk bank na".split(" "),
);

/** What to search the book with: the PO when one was found, else the payer's distinctive name words. */
function searchTextOf(v: BankLineView): string {
  if (v.pos.length) return `PO ${v.pos[0]}`;
  return (v.party || "")
    .toLowerCase()
    .split(/[^a-z0-9&'-]+/)
    .filter((w) => w.length >= 3 && !GENERIC.has(w))
    .join(" ");
}

/**
 * Order / invoice numbers in the payment details: "/URI/8937 8939 8952", "PO21399, 21503",
 * "INV GP/25-26/047,048,055" and "GP 25 26 070A 074A" (→ GP2526047…, GP2526070A…). The bank's
 * own reference, the amounts and the ROC / account numbers are left out.
 */
export function referenceNumbersOf(particulars: string): string[] {
  const details = particulars
    .replace(/\s(?:REF|GROSS|LESS COSTS)\s.*$/, "")
    .replace(/\/ROC\/[^/\s]*(?:\s+[^/\s]+)*/g, " ")
    .replace(/\bFROM\s.+?\sVIA\s/, " ");
  const out = new Set<string>();
  for (const m of details.matchAll(/\bGP\s*\/?\s*(\d{2})\s*[-/ ]\s*(\d{2})\s*\/?\s*((?:\d{3}[A-Z]?)(?:\s*[, ]\s*\d{3}[A-Z]?)*)/gi)) {
    for (const n of m[3]!.split(/[\s,]+/)) if (/^\d{3}[A-Z]?$/i.test(n)) out.add(`GP${m[1]}${m[2]}${n.toUpperCase()}`);
  }
  for (const m of details.replace(/\bGP\s*\/?\s*\d{2}\s*[-/ ]\s*\d{2}[^A-Z]*/gi, " ").matchAll(/(?<![\d.,])(\d{4,8})(?![\d.,]\d)/g)) out.add(m[1]!);
  return [...out];
}

export async function listBankLines(opts: { limit?: number; suggest?: boolean } = {}): Promise<BankLineView[]> {
  if (!mailStoreConfigured()) return [];
  const rows = await getMailStore().listRecords({ kind: "bank_line", limit: 5000 });
  // duplicateOf: a second copy of a payment stored before ids were reference-based; never shown.
  const views = rows
    .filter((r) => !r.data.duplicateOf)
    .map(viewOf).sort((a, b) => b.date.localeCompare(a.date)).slice(0, opts.limit ?? 200);
  if (opts.suggest !== false) {
    const open = views.filter((v) => v.status === "po_found" || v.status === "unmatched").slice(0, 40);
    await Promise.all(
      open.map(async (v) => {
        // Deals that carry an order / invoice number from the payment details come first.
        const byRef = await dealsByReferences([...v.pos, ...referenceNumbersOf(v.particulars || "")]).catch(() => []);
        const q = searchTextOf(v);
        const byText = q ? await searchDealsForUpdate(q).catch(() => []) : [];
        const seen = new Set<string>();
        v.suggestions = [...byRef.map((x) => x.deal), ...byText].filter((d) => !seen.has(d.id) && seen.add(d.id)).slice(0, 4);
        if (v.status === "unmatched" && byRef.length) {
          v.status = "po_found";
          v.pos = byRef[0]!.hits;
        }
      }),
    );
  }
  return views;
}

async function loadLine(id: string): Promise<MailRecord> {
  if (!LINE_ID.test(id)) throw new DealUpdateError("Unknown bank line.", 404);
  if (!mailStoreConfigured()) throw new DealUpdateError("No database is connected.", 503);
  const hit = (await getMailStore().listRecords({ kind: "bank_line", limit: 5000 })).find((r) => r.id === id);
  if (!hit) throw new DealUpdateError("That bank line was not found. Upload the statement again.", 404);
  return hit;
}

/** The stored record of a view (without the fields the view adds). */
function storedOf(v: BankLineView): BankLineRecord {
  const d: Partial<BankLineView> = { ...v };
  delete d.id;
  delete d.status;
  delete d.suggestions;
  return d as BankLineRecord;
}

async function saveLine(r: MailRecord, data: BankLineRecord, dealKey: string | null) {
  await getMailStore().upsertRecords([{ kind: "bank_line", id: r.id, dealKey, data: data as unknown as Record<string, unknown>, createdAt: r.createdAt }]);
}

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/**
 * Record a bank line on a deal (after the person confirmed it in the app): a payment on the PO,
 * a team note and a notification; the line is marked recorded.
 */
export async function reconcileBankLine(body: Record<string, unknown>): Promise<{ line: BankLineView; update: DealUpdateRecord }> {
  const id = clean(body.id, 40);
  const rec = await loadLine(id);
  const line = viewOf(rec);
  if (line.status === "recorded") throw new DealUpdateError(`Already recorded on ${line.reconciled?.dealCode || "a deal"}.`, 409);
  if (line.status === "matched") throw new DealUpdateError("This line already matches a payment email, which is on the ledger.", 409);
  const dealId = clean(body.dealId, 400);
  if (!dealId) throw new DealUpdateError("Pick the deal this payment is for.");
  const credit = line.amountInr > 0;
  return recordLine(rec, line, {
    dealId,
    po: clean(body.po, 60) || null,
    alsoPos: [],
    side: SIDES.has(body.side as PaymentSide) ? (body.side as PaymentSide) : credit ? "buyer" : "factory",
    // The payer's invoice is for the gross amount; bank charges come off after it left them.
    basis: body.basis === "net" ? "net" : "gross",
    author: clean(body.author, 80) || "team",
    extra: clean(body.note, 500),
    auto: false,
  });
}

async function recordLine(
  rec: MailRecord,
  line: BankLineView,
  o: { dealId: string; po: string | null; alsoPos: string[]; side: PaymentSide; basis: "gross" | "net"; author: string; extra: string; auto: boolean },
): Promise<{ line: BankLineView; update: DealUpdateRecord }> {
  const { po, side, author } = o;
  const credit = line.amountInr > 0;
  const amount = o.basis === "gross" && line.gross ? line.gross : Math.abs(line.amountInr);
  const currency = line.currency || "INR";
  const facts = [
    line.party ? `${credit ? "From" : "To"} ${line.party}` : "",
    line.reference ? `bank ref ${line.reference}` : "",
    o.alsoPos.length ? `covers POs ${[po, ...o.alsoPos].join(", ")}` : "",
    line.gross && line.charges ? `${currency} ${Math.abs(line.amountInr).toLocaleString("en-US", { minimumFractionDigits: 2 })} reached the account after ${line.charges.currency} ${line.charges.amount.toFixed(2)} bank charges` : "",
    o.extra,
  ].filter(Boolean);

  const update = await applyDealUpdate(
    {
      id: updateIdOf(rec.id),
      type: "payment",
      dealId: o.dealId,
      po,
      channel: "bank",
      note: facts.join(". "),
      author,
      payment: {
        kind: credit ? "payment_received" : "payment_sent",
        side,
        amount: Math.round(amount * 100) / 100,
        currency,
        date: line.date,
        reference: line.reference,
      },
      sourceText: line.particulars,
    },
    { bankLineId: rec.id, alsoPos: o.alsoPos, auto: o.auto },
  );

  const reconciled: BankReconciliation = {
    status: "recorded",
    dealKey: update.dealKey,
    dealId: update.dealId,
    dealCode: update.dealCode,
    href: update.href,
    po,
    side,
    amount: update.payment?.amount ?? amount,
    by: author,
    at: new Date().toISOString(),
    auto: o.auto,
  };
  const pos = o.auto ? line.pos : po ? [po] : line.pos;
  const data: BankLineRecord = { ...storedOf(line), pos, poHow: o.auto ? line.poHow : po ? "manual" : line.poHow, reconciled, updateId: update.id, autoWhy: null };
  await saveLine(rec, data, update.dealKey);
  return { line: { ...data, id: rec.id, status: "recorded", suggestions: [] }, update };
}

/** Distinctive words of a company name ("Petrageous Designs Ltd." → petrageous, designs). */
const nameWords = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9&]+/)
    .filter((w) => w.length >= 4 && !GENERIC.has(w));

/** The payer on the advice is the deal's buyer: they share a distinctive name word. */
export function payerIsBuyer(party: string | null | undefined, buyers: string[]): boolean {
  if (!party) return false;
  const mine = new Set(nameWords(party));
  return buyers.some((b) => nameWords(b).some((w) => mine.has(w)));
}

/**
 * Should this bank credit be recorded without a person? Yes only when every PO / invoice number in
 * it is on one deal and the payer is that deal's buyer; and, when the deal has them, the currency is
 * the deal's and the amount is no more than what is still owed on those POs (a part payment is fine).
 * Many deals have no PO value yet: those two checks are skipped there, the first two never are.
 * Anything else stays in "Needs a deal" with the reason.
 */
export async function autoMatchOf(line: BankLineView): Promise<
  | { ok: true; dealId: string; po: string; alsoPos: string[] }
  | { ok: false; why: string }
> {
  if (line.amountInr <= 0) return { ok: false, why: "Money sent out is matched by a person." };
  const refs = [...line.pos, ...referenceNumbersOf(line.particulars || "")];
  const hit = await bankPaymentDeal(refs, line.pos);
  if (!hit.ok) return hit;
  const code = hit.deal.code;
  if (!payerIsBuyer(line.party, hit.buyers)) return { ok: false, why: line.party ? `${line.party} is not the buyer on ${code}.` : "The payer is not named." };
  const currency = line.currency || "INR";
  const dealCurrency = hit.currency || hit.deal.currency;
  if (dealCurrency && dealCurrency.toUpperCase() !== currency.toUpperCase()) return { ok: false, why: `Paid in ${currency}; ${code} is in ${dealCurrency}.` };
  const amount = line.gross || Math.abs(line.amountInr);
  // A deal with no PO value yet has nothing to check the amount against: the deal and the payer settle it.
  if (hit.outstanding != null) {
    const money = (n: number) => `${currency} ${n.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
    if (hit.outstanding <= 0) return { ok: false, why: `${code} is already paid in full on ${hit.pos.join(", ")}.` };
    if (amount > hit.outstanding * 1.02 + 1) return { ok: false, why: `${money(amount)} is more than the ${money(hit.outstanding)} still owed on ${code}.` };
  }
  const [po, ...alsoPos] = hit.pos;
  return { ok: true, dealId: hit.deal.id, po: po!, alsoPos };
}

/**
 * Record the open bank credits that clearly belong to one deal (see autoMatchOf), and note on
 * the others why they need a person. Lines someone already undid are left alone.
 */
export async function autoRecordBankLines(ids?: string[]): Promise<{ recorded: number; checked: number }> {
  if (!mailStoreConfigured()) return { recorded: 0, checked: 0 };
  // With ids: those lines, plus open lines never checked yet (stored before this existed).
  const want = ids ? new Set(ids) : null;
  const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
  const rows = (await getMailStore().listRecords({ kind: "bank_line", limit: 5000 })).filter(
    (r) => !r.data.duplicateOf && !r.data.noAuto && (!want || want.has(r.id) || r.data.autoWhy === undefined),
  );
  let recorded = 0;
  let checked = 0;
  for (const r of rows) {
    const line = viewOf(r);
    if ((line.status !== "po_found" && line.status !== "unmatched") || line.amountInr <= 0 || line.date < yearAgo) continue;
    checked += 1;
    const m = await autoMatchOf(line).catch((err) => ({ ok: false as const, why: err instanceof Error ? err.message : "Could not check." }));
    if (m.ok) {
      try {
        await recordLine(r, line, { dealId: m.dealId, po: m.po, alsoPos: m.alsoPos, side: "buyer", basis: "gross", author: "Auto-match", extra: "Recorded automatically from the bank", auto: true });
        recorded += 1;
        continue;
      } catch (err) {
        await saveLine(r, { ...storedOf(line), autoWhy: err instanceof Error ? err.message : "Could not record." }, r.dealKey);
        continue;
      }
    }
    if (line.autoWhy !== m.why) await saveLine(r, { ...storedOf(line), autoWhy: m.why }, r.dealKey);
  }
  return { recorded, checked };
}

/** Not a deal payment: keep the line, out of the "needs a deal" list. */
export async function ignoreBankLine(id: string, by: string): Promise<BankLineView> {
  const rec = await loadLine(id);
  const line = viewOf(rec);
  if (line.status === "recorded") throw new DealUpdateError("Undo the recorded payment first.", 409);
  const data: BankLineRecord = {
    ...storedOf(line),
    reconciled: { status: "ignored", dealKey: null, dealId: null, dealCode: null, href: null, po: null, side: null, amount: null, by: clean(by, 80) || "team", at: new Date().toISOString() },
  };
  await saveLine(rec, data, null);
  return { ...data, id: rec.id, status: "ignored", suggestions: [] };
}

/**
 * Put a line under an expense head (not a deal payment), optionally charged to a deal.
 * A line recorded as a deal payment must be undone first.
 */
export async function tagBankLine(body: Record<string, unknown>): Promise<BankLineView> {
  const rec = await loadLine(typeof body.id === "string" ? body.id : "");
  const line = viewOf(rec);
  if (line.status === "recorded") throw new DealUpdateError("This line is recorded as a deal payment. Undo it first.", 409);
  if (line.status === "matched") throw new DealUpdateError("This line matches a payment email, which is on the ledger.", 409);
  if (!isExpenseHead(body.head)) throw new DealUpdateError("Pick an expense head.", 400);
  let deal: Deal | null = null;
  if (typeof body.dealId === "string" && body.dealId) {
    const book = await getCopilotBook();
    deal = book.byId.get(body.dealId) || findDealByRef(book.deals, body.dealId) || null;
    if (!deal) throw new DealUpdateError("That deal was not found.", 404);
  }
  const data: BankLineRecord = {
    ...storedOf(line),
    reconciled: null,
    expense: {
      head: body.head,
      dealId: deal?.id ?? null,
      dealCode: deal?.code ?? null,
      href: deal ? shortDealHref(deal) : null,
      note: clean(body.note, 300) || null,
      by: clean(body.by, 80) || "team",
      at: new Date().toISOString(),
    },
  };
  await saveLine(rec, data, deal?.id ?? null);
  return { ...data, id: rec.id, status: "expense", suggestions: [] };
}

/** Undo: a recorded line's payment is taken back (via the deal update); an ignored or tagged line is reopened. */
export async function reopenBankLine(id: string, by: string): Promise<BankLineView> {
  const rec = await loadLine(id);
  const line = viewOf(rec);
  if (line.status === "recorded" && line.updateId) {
    await undoDealUpdate(line.updateId, clean(by, 80) || "team");
  } else if (line.status === "ignored" || line.status === "expense") {
    await saveLine(rec, { ...storedOf(line), reconciled: null, expense: null }, null);
  }
  const [fresh] = (await getMailStore().listRecords({ kind: "bank_line", limit: 5000 })).filter((r) => r.id === id);
  return viewOf(fresh || rec);
}
