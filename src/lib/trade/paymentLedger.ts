/**
 * Payment reconciliation: payment emails (src/lib/mail/payments.ts) matched to orders.
 *
 *  - Each payment is matched to POs across the whole book (not only the deal the mail was
 *    filed under), so a remittance for three POs lands on all three orders.
 *  - Multi-PO payments are split by the amounts the advice states; otherwise pro rata to
 *    PO value when every PO value is known; otherwise kept as one shared amount.
 *  - Per order: PO value, money confirmed received, money the payer says it sent (not yet
 *    confirmed), open requests, and the outstanding balance when currencies match.
 *  - The balance is measured against the document of origin, in this order: the buyer's PO,
 *    else the PI, else the commercial invoice, else what the payment requests invoiced.
 *  - A deal of the last year with a PO / PI / invoice value gets its ledger opened even before
 *    any payment arrives, so what is owed shows from day one.
 * Client-safe and pure.
 */
import { mailHref } from "@/lib/mail/mailLink";
import { isBankAdviceEntry, isOffMailEntry, normPo, type PaymentEntry, type PaymentKind, type PaymentSide } from "@/lib/mail/payments";
import type { CommercialDocument, Deal } from "@/types/trade";
import { isInvoiceDoc, isNonCommercialFile } from "./documentSide";
import { buildInvoiceRegister, posForInvoice } from "./invoiceRegister";

export type LedgerLine = {
  entryId: string;
  date: string;
  kind: PaymentKind;
  side: PaymentSide | null;
  /** Amount booked to this order; null when a multi-PO payment could not be split. */
  amount: number | null;
  /** Whole payment amount (differs from `amount` when split). */
  total: number | null;
  currency: string | null;
  split: "whole" | "stated" | "pro_rata" | "shared";
  /** Other orders the same payment covers. */
  alsoCovers: string[];
  reference: string | null;
  subject: string;
  summary: string | null;
  mailHref: string | null;
  /** Logged through Copilot from WhatsApp / a call — no email behind it. */
  offMail: boolean;
  /** Recorded by matching an uploaded bank advice / statement line to the deal. */
  bankAdvice: boolean;
  /** A person put this payment on this PO by hand. */
  manual?: { by: string; at: string; note: string | null; wasPos: string[] } | null;
};

/** The document an order's balance is measured against. */
export type LedgerBasis = "po" | "pi" | "commercial_invoice" | "invoiced";

export const BASIS_LABELS: Record<LedgerBasis, string> = {
  po: "PO value",
  pi: "PI value",
  commercial_invoice: "Commercial invoice",
  invoiced: "Invoiced (payment requests)",
};

export type OrderStatus = "no_value" | "unpaid" | "part_paid" | "paid" | "overpaid" | "currency_mismatch";

export type OrderLedger = {
  po: string;
  dealId: string | null;
  dealCode: string | null;
  currency: string | null;
  /** What the buyer owes for the order (buyer PO value). */
  poValue: number | null;
  /** What is owed to the factory (factory PI value). */
  factoryValue: number | null;
  /** What the balance is measured against: PO, else PI, else commercial invoice, else payment requests. */
  basis: LedgerBasis | null;
  /** The amount of that document (or of the payment requests). */
  basisValue: number | null;
  /** Number / file of the document of origin, when the basis is a document. */
  basisDoc: { number: string | null; fileName: string | null; side: "buyer" | "factory" } | null;
  invoiced: number;
  /** Opened from the deal's PO / PI / invoice; no payment mail has named it yet. */
  openedFromDocument: boolean;
  /** Agency order (buyer pays the factory directly). */
  agency: boolean;
  buyer: { received: number; sentUnconfirmed: number; requestedOpen: number };
  factory: { paid: number; requestedOpen: number };
  outstanding: number | null;
  status: OrderStatus;
  /** Shared payments not split per PO (amount unknown per order). */
  sharedUnsplit: number;
  lines: LedgerLine[];
};

export type PaymentLedger = {
  orders: OrderLedger[];
  /** Payments that name no PO the book knows. */
  unmatched: { entry: PaymentEntry; mailHref: string | null; pos: string[] }[];
};

type Indexed = { deal: Deal; po: string };

type Origin = {
  basis: Exclude<LedgerBasis, "invoiced">;
  side: "buyer" | "factory";
  currency: string | null;
  /** Each counted document (one per number; the newest version of each). */
  docs: CommercialDocument[];
  total: number;
};

const kindOf = (d: CommercialDocument): Origin["basis"] => (isInvoiceDoc(d) ? "commercial_invoice" : d.docType === "po" ? "po" : "pi");

/**
 * The deal's document of origin for the ledger: the buyer's PO, else a PI, else a commercial
 * invoice. Buyer side first; on agency deals the buyer pays the factory directly, so the factory's
 * PI / invoice is what the buyer owes when there is no buyer document.
 */
export function ledgerOrigin(deal: Deal): Origin | null {
  const all = deal.commercialDocs?.length ? deal.commercialDocs : [deal.po, deal.pi].filter((d): d is CommercialDocument => Boolean(d));
  const priced = all.filter((d) => (d.totalAmount || 0) > 0 && d.side !== "freight" && !isNonCommercialFile(d.fileName));
  const agency = (deal.commercialModel || "agency_commission") === "agency_commission";
  const sides: Origin["side"][] = agency ? ["buyer", "factory"] : ["buyer"];
  const sideOf = (d: CommercialDocument) => d.side || (d.docType === "po" ? "buyer" : "factory");
  for (const basis of ["po", "pi", "commercial_invoice"] as const) {
    for (const side of sides) {
      const pool = priced.filter((d) => sideOf(d) === side && kindOf(d) === basis);
      if (!pool.length) continue;
      // commercialDocs are newest first: the first of each number is its latest version.
      const seen = new Set<string>();
      const docs = pool.filter((d, i) => {
        const key = normPo(d.docNumber || d.fileName || `#${i}`);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      const currencies = new Set(docs.map((d) => (d.currency || "").toUpperCase()).filter(Boolean));
      return {
        basis,
        side,
        currency: currencies.size === 1 ? [...currencies][0]! : null,
        docs,
        total: Math.round(docs.reduce((n, d) => n + (d.totalAmount || 0), 0) * 100) / 100,
      };
    }
  }
  return null;
}

/** The origin document this order is for (same number), else the deal's whole origin. */
function originFor(origin: Origin, po: string) {
  const doc = origin.docs.find((d) => d.docNumber && normPo(d.docNumber) === po);
  if (doc) return { value: doc.totalAmount || null, doc };
  return { value: origin.total || null, doc: origin.docs.length === 1 ? origin.docs[0]! : null };
}

const YEAR = 365 * 86_400_000;

function indexByPo(deals: Deal[]) {
  const by = new Map<string, Indexed>();
  for (const deal of deals) {
    const pos = new Set<string>();
    for (const p of deal.mailboxPoNumbers || []) pos.add(normPo(p));
    if (deal.po?.docNumber) pos.add(normPo(deal.po.docNumber));
    for (const p of pos) {
      if (p.length < 3) continue;
      const prev = by.get(p);
      // Prefer the deal that carries the PO document (it has the value).
      if (!prev || (!prev.deal.po?.totalAmount && deal.po?.totalAmount)) by.set(p, { deal, po: p });
    }
  }
  return by;
}

const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, 0.01 * Math.max(a, b));
const DAY = 86_400_000;

export function buildPaymentLedger(entries: PaymentEntry[], deals: Deal[]): PaymentLedger {
  const byPo = indexByPo(deals);
  const register = buildInvoiceRegister(deals);
  const byKey = new Map(deals.map((d) => [d.mailboxSourceId || d.id, d]));
  const byId = new Map(deals.map((d) => [d.id, d]));
  const orders = new Map<string, OrderLedger>();
  const unmatched: PaymentLedger["unmatched"] = [];

  const order = (hit: Indexed): OrderLedger => {
    let o = orders.get(hit.po);
    if (!o) {
      const d = hit.deal;
      o = {
        po: hit.po,
        dealId: d.id,
        dealCode: d.code,
        currency: d.po?.currency || d.pi?.currency || null,
        poValue: d.po?.totalAmount || null,
        factoryValue: d.pi?.totalAmount || null,
        basis: null,
        basisValue: null,
        basisDoc: null,
        invoiced: 0,
        openedFromDocument: false,
        agency: (d.commercialModel || "agency_commission") === "agency_commission",
        buyer: { received: 0, sentUnconfirmed: 0, requestedOpen: 0 },
        factory: { paid: 0, requestedOpen: 0 },
        outstanding: null,
        status: "no_value",
        sharedUnsplit: 0,
        lines: [],
      };
      orders.set(hit.po, o);
    }
    return o;
  };

  // The same payment often arrives twice (a reply quoting the advice, a copy in another mailbox):
  // same kind, side and amount with the same bank reference, or within a week without one, is one payment.
  const kept: PaymentEntry[] = [];
  for (const e of [...entries].sort((a, b) => a.mailDate.localeCompare(b.mailDate))) {
    const dup =
      e.amount != null &&
      kept.some(
        (k) =>
          k.kind === e.kind &&
          k.side === e.side &&
          k.amount === e.amount &&
          (e.reference && k.reference ? k.reference === e.reference : Math.abs(Date.parse(k.mailDate) - Date.parse(e.mailDate)) < 7 * DAY),
      );
    if (!dup) kept.push(e);
  }

  for (const e of kept) {
    if (e.status !== "done" || !e.kind || e.kind === "other") continue;
    const home = e.dealKey ? byKey.get(e.dealKey) : undefined;
    const offMail = isOffMailEntry(e);
    const href = home && !offMail ? mailHref(home, e.id) : null;
    // Which orders does it cover? Stated POs first, else the PO of the deal the mail sits in.
    let targets = [...new Map(e.allocations.filter((a) => a.po).map((a) => [normPo(a.po!), a])).values()]
      .map((a) => ({ a, hit: byPo.get(normPo(a.po!)) }))
      .filter((x): x is { a: (typeof e.allocations)[number]; hit: Indexed } => Boolean(x.hit));
    if (!targets.length) {
      // Payment names only an invoice number: the invoice register says which PO(s) it belongs to.
      const seen = new Set<string>();
      for (const a of e.allocations) {
        for (const po of posForInvoice(register, a.invoice)) {
          const hit = byPo.get(normPo(po));
          if (!hit || seen.has(hit.po)) continue;
          seen.add(hit.po);
          targets.push({ a: { po: hit.po, invoice: a.invoice, amount: a.amount }, hit });
        }
      }
    }
    if (!targets.length && home) {
      const own = [...new Set((home.mailboxPoNumbers || []).map(normPo))].map((p) => byPo.get(p)).filter((h): h is Indexed => Boolean(h));
      if (own.length === 1) targets = [{ a: { po: own[0]!.po, invoice: null, amount: null }, hit: own[0]! }];
    }
    if (!targets.length) {
      unmatched.push({ entry: e, mailHref: href, pos: e.allocations.map((a) => a.po || "").filter(Boolean) });
      continue;
    }
    const stated = targets.every((t) => t.a.amount != null);
    const values = targets.map((t) => (e.side === "factory" ? t.hit.deal.pi?.totalAmount : t.hit.deal.po?.totalAmount) || null);
    const valueSum = values.every((v) => v) ? values.reduce<number>((s, v) => s + (v || 0), 0) : 0;
    targets.forEach((t, i) => {
      const many = targets.length > 1;
      const amount = !many
        ? (e.amount ?? t.a.amount) // one order: the money that moved, not the invoice line it quotes
        : stated
          ? t.a.amount
          : valueSum && e.amount
            ? Math.round((e.amount * values[i]!) / valueSum * 100) / 100
            : null;
      const split: LedgerLine["split"] = !many ? "whole" : stated ? "stated" : amount != null ? "pro_rata" : "shared";
      const o = order(t.hit);
      o.lines.push({
        entryId: e.id,
        date: e.valueDate || e.mailDate.slice(0, 10),
        kind: e.kind!,
        side: e.side,
        amount,
        total: e.amount,
        currency: e.currency,
        split,
        alsoCovers: many ? targets.filter((x) => x !== t).map((x) => x.hit.deal.code) : [],
        reference: e.reference,
        subject: e.subject,
        summary: e.summary,
        mailHref: href,
        offMail,
        bankAdvice: offMail && isBankAdviceEntry(e),
        manual: e.matchedBy?.po ? { by: e.matchedBy.by, at: e.matchedBy.at, note: e.matchedBy.note, wasPos: e.matchedBy.wasPos } : null,
      });
    });
  }

  // Open a ledger against the document of origin for recent deals no payment has named yet.
  const cutoff = Date.now() - YEAR;
  const origins = new Map<string, Origin | null>();
  const originOf = (deal: Deal) => {
    if (!origins.has(deal.id)) origins.set(deal.id, ledgerOrigin(deal));
    return origins.get(deal.id)!;
  };
  const dealsWithOrders = new Set([...orders.values()].map((o) => o.dealId));
  for (const deal of deals) {
    if ((Date.parse(deal.updatedAt || deal.createdAt || "") || 0) < cutoff) continue;
    const origin = originOf(deal);
    if (!origin) continue;
    const has = dealsWithOrders.has(deal.id);
    // Payments are keyed by PO number, so only a PO opens a second order beside one payments already made;
    // a PI / invoice number would be the same order twice.
    if (has && origin.basis !== "po") continue;
    const numbered = origin.docs.filter((d) => d.docNumber && normPo(d.docNumber).length >= 3);
    // Without a document number the order is keyed by the deal code, and only when the deal has no order yet.
    const keys = numbered.length ? numbered.map((d) => normPo(d.docNumber!)) : has ? [] : [normPo(deal.code || deal.id)];
    const own = has ? [...orders.values()].filter((o) => o.dealId === deal.id).map((o) => o.po) : [];
    for (const key of keys) {
      // "PO-14946/26" and "14946" are the same order.
      if (orders.has(key) || own.some((k) => k.includes(key) || key.includes(k))) continue;
      const o = order({ deal, po: key });
      o.openedFromDocument = true;
    }
  }

  for (const o of orders.values()) {
    o.lines.sort((a, b) => a.date.localeCompare(b.date));
    const sameCcy = (l: LedgerLine) => !o.currency || !l.currency || l.currency === o.currency;
    // Only the buyer's money counts toward what the buyer owes; freight / commission lines are listed, not netted.
    const buyer = o.lines.filter((l) => l.side === "buyer" || l.side === null);
    const factory = o.lines.filter((l) => l.side === "factory");
    const received = buyer.filter((l) => l.kind === "payment_received");
    // "We have paid" counts until a matching receipt confirms it (then it is the same money).
    const sent = buyer.filter(
      (l) =>
        l.kind === "payment_sent" &&
        !received.some((r) => r.amount != null && l.amount != null && near(r.amount, l.amount) && Math.abs(Date.parse(r.date) - Date.parse(l.date)) < 30 * DAY),
    );
    const paidAfter = (l: LedgerLine, pool: LedgerLine[]) =>
      pool.some((p) => p.date >= l.date && (l.amount == null || p.amount == null || near(p.amount, l.amount) || p.amount > l.amount));
    const sum = (ls: LedgerLine[]) => ls.reduce((s, l) => s + (l.amount || 0), 0);
    o.buyer.received = sum(received);
    o.buyer.sentUnconfirmed = sum(sent);
    o.buyer.requestedOpen = sum(buyer.filter((l) => l.kind === "payment_request" && !paidAfter(l, [...received, ...sent])));
    o.factory.paid = sum(factory.filter((l) => l.kind !== "payment_request"));
    o.factory.requestedOpen = sum(factory.filter((l) => l.kind === "payment_request" && !paidAfter(l, factory.filter((x) => x.kind !== "payment_request"))));
    o.sharedUnsplit = o.lines.filter((l) => l.split === "shared").length;
    const paid = o.buyer.received + o.buyer.sentUnconfirmed;
    const requests = buyer.filter((l) => l.kind === "payment_request" && l.amount != null);
    // Invoiced = the largest request per invoice/date (reminders repeat the same bill).
    o.invoiced = Math.round(
      [...new Map(requests.map((l) => [`${l.amount}`, l.amount!])).values()].reduce((s, v) => s + v, 0) * 100,
    ) / 100;
    if (!o.currency) o.currency = [...requests, ...received, ...sent].find((l) => l.currency)?.currency || null;
    // Document of origin: PO, else PI, else commercial invoice (factory's on agency deals); else the payment requests.
    const deal = o.dealId ? byId.get(o.dealId) : undefined;
    const origin = deal ? originOf(deal) : null;
    const fromDoc = origin ? originFor(origin, o.po) : null;
    if (origin && fromDoc?.value) {
      o.basis = origin.basis;
      o.basisValue = fromDoc.value;
      o.basisDoc = { number: fromDoc.doc?.docNumber || null, fileName: fromDoc.doc?.fileName || null, side: origin.side };
      // The document sets the order's currency; payment lines in another currency then show as a mismatch.
      o.currency = origin.currency || o.currency;
    } else if (o.invoiced) {
      o.basis = "invoiced";
      o.basisValue = o.invoiced;
    }
    const basisValue = o.basisValue;
    if (!basisValue) o.status = "no_value";
    else if ([...received, ...sent].some((l) => !sameCcy(l))) o.status = "currency_mismatch";
    else {
      o.outstanding = Math.round((basisValue - paid) * 100) / 100;
      const tol = Math.max(1, basisValue * 0.01);
      o.status = paid <= 0 ? "unpaid" : o.outstanding > tol ? "part_paid" : o.outstanding < -tol ? "overpaid" : "paid";
    }
  }
  return { orders: [...orders.values()], unmatched };
}

/** Orders a deal is part of (its own POs). */
export function ordersForDeal(ledger: PaymentLedger, deal: Deal) {
  const mine = new Set((deal.mailboxPoNumbers || []).map(normPo));
  if (deal.po?.docNumber) mine.add(normPo(deal.po.docNumber));
  return ledger.orders.filter((o) => mine.has(o.po) || o.dealId === deal.id);
}
