/**
 * Buyer-wise order summary as fishbones (/orders).
 *
 * Each order (one deal: its buyer PO and factory PI) is drawn as a fish:
 * the spine runs from the order on the left to its ship date (the head) on the
 * right, and six bones hang off it, one per stage. Every bone carries its start
 * date, days spent against a standard, and how well the mail evidences it.
 * Orders are grouped under their buyer, and each buyer group collapses like an
 * Excel row group.
 */
import type { Deal, DealStage, SourceMessage, SourceMessageKind } from "@/types/trade";
import { cleanPoNumbers } from "@/lib/trade/dealReference";
import { dealLastActivity, dealSupplier, dealValueUsd } from "@/lib/trade/dealDisplay";
import { dealCommercialModel } from "@/lib/trade/commercialModel";
import { agencyCommissionForDeal, DEFAULT_AGENCY_COMMISSION_PCT, type BuyerCommissionRate } from "@/lib/trade/agencyCommission";
import type { CommercialDocument } from "@/types/trade";
import type { CommissionEntry } from "@/lib/trade/commissionParse";
import { stepKeyOf, type StepRecord, type StepRecords } from "@/lib/trade/orderSteps";

const DAY = 86_400_000;
/** Same window as the inbox (src/lib/mail/viewWindow.ts): one year shown, quiet for a year = dead. */
const VIEW_DAYS = 365;
const DEAD_DAYS = 365;
/** Margin floor (policy POL-FIN-001). */
export const MARGIN_FLOOR_PCT = 8;

export interface BoneDef {
  key: string;
  label: string;
  /** Standard days for the stage; over it, the days turn red. */
  sla: number;
}

/**
 * The stages an order actually goes through in this book's mail (checked on
 * the processed threads, Dec 2026: of 500 threads, 331 are booking or
 * shipping documents, 69 PI/PO, 46 payment, 17 inspection, and only 34 are
 * enquiry, quote, sample or artwork). Pre-order mail is kept as context on
 * the first stage rather than drawn as bones of its own.
 */
export const BONES: BoneDef[] = [
  { key: "order", label: "PO and PI", sla: 7 },
  { key: "production", label: "Production and inspection", sla: 45 },
  { key: "booking", label: "Booking", sla: 10 },
  { key: "docs", label: "Shipping documents", sla: 10 },
  { key: "payment", label: "Payment", sla: 30 },
];
const B = { order: 0, production: 1, booking: 2, docs: 3, payment: 4 } as const;
const PRE = -1;

export type BoneState = "done" | "now" | "future";
/**
 * clip = mail evidences it; hand = no mail, but someone on the team confirmed it here;
 * inferred = stage passed but no mail shows it; missing = current stage with nothing yet.
 */
export type Evidence = "clip" | "hand" | "inferred" | "missing" | "none";

export interface Bone {
  def: BoneDef;
  index: number;
  state: BoneState;
  start: string | null;
  days: number | null;
  over: boolean;
  evidence: Evidence;
  sources: SourceMessage[];
  /** Red flags raised on this bone (discrepancy, failed inspection, missing docs, overdue payment). */
  flags: string[];
  /** Confirmed by hand on the orders page (done on a date, or not needed). */
  confirmed?: StepRecord;
}

export interface OrderMargin {
  kind: "trader" | "agency";
  amount: number;
  pct: number;
  /** What is needed but not read from the mail. */
  missing: string | null;
  sell?: number;
  buy?: number;
  freight?: number;
  /** Where each figure came from, when not this thread's own PO / PI. */
  notes?: string[];
  /** Agency: true when the buyer has no saved rate and the 5% default applies. */
  defaultRate?: boolean;
  /**
   * Agency: where the commission comes from.
   * real = this PO's row in a commission sheet or invoice; buyer = this buyer's rate on its other POs
   * in those files; read = the commission checklist; saved = the rate saved for the buyer; default = 5%.
   */
  source?: "real" | "buyer" | "read" | "saved" | "default";
  /** Agency, real: the commission rows behind the figure. */
  commissionRows?: CommissionEntry[];
  /** Per-item margin where the PO and PI lines share an item code. */
  lines?: { code: string; desc: string; qty: number; sell: number; buy: number }[];
}

export interface OrderFish {
  deal: Deal;
  po: string | null;
  pi: string | null;
  label: string;
  supplier: string;
  /** Set when the buyer was not on this thread and came from another source (see resolveBuyers). */
  buyerNote?: string;
  bones: Bone[];
  current: number;
  /** Mail about the enquiry, quote, sample or artwork, before the PO. */
  preOrder: SourceMessage[];
  orderDate: string | null;
  shipDate: string | null;
  /** Days past the ship date while still not shipped (positive = late). */
  lateDays: number;
  value: number;
  /** Set when the value came from another thread's PO / PI. */
  valueNote: string | null;
  currency: string;
  incoterm: string;
  margin: OrderMargin | null;
  exceptions: string[];
}

export interface BuyerGroup {
  key: string;
  name: string;
  orders: OrderFish[];
  value: number;
  exceptions: number;
  nextShip: string | null;
}

function boneOfStage(stage: DealStage): number {
  switch (stage) {
    case "packaging":
    case "production":
      return B.production;
    case "booking":
      return B.booking;
    case "docs_payment":
      return B.payment;
    case "closed":
      return BONES.length;
    default:
      return B.order; // requirement … samples, pi_po: the order is being placed
  }
}

const KIND_BONE: Partial<Record<SourceMessageKind, number>> = {
  requirement: PRE,
  quote: PRE,
  artwork: PRE,
  samples: PRE,
  pi: B.order,
  po: B.order,
  packaging: B.production,
  production: B.production,
  inspection: B.production,
  booking: B.booking,
  payment: B.payment,
  commission: B.payment,
};

// Subject wording seen in the book, checked latest stage first: "FULL SET OF
// DOCUMENTS FOR PO # 8937" is documents, "INSPECTION PO 8588" is inspection.
const SUBJECT_RULES: [number, RegExp][] = [
  [B.payment, /\b(payment|remittance|swift|t\/?t\b|advance|balance due|overdue|debit|credit note|commission|bank details)/i],
  [B.docs, /\b(b\/?l\b|bill of lading|obl\b|telex|documents?\b|docs\b|invoice|packing list|coo\b|certificate|sob\b|shipped on board)/i],
  [B.booking, /\b(booking|book today|vessel|sailing|etd\b|eta\b|container|40\s?hq|20\s?ft|40'|20'|lcl\b|fcl\b|stuffing|carting|cbm\b|forwarder|freight|console|consignee)/i],
  [B.production, /\b(inspection|qc\b|quality|aql\b|production|in-?line|pp sample|top sample|shortage|short shipped)/i],
  [B.order, /\b(p\.?o\.?\b|purchase order|pi\b|proforma|performa|order confirmation|new order|revised po)/i],
  [PRE, /\b(quot|price|costing|rfq|sampl|artwork|label|barcode|requirement)/i],
];

/** The stage one email belongs to, or null when nothing tells. */
export function stageOfSource(s: SourceMessage): number | null {
  const subject = s.subject || s.label || "";
  const bySubject = SUBJECT_RULES.find(([, re]) => re.test(subject))?.[0] ?? null;
  let byKind: number | null = null;
  if (s.kind !== "other") byKind = s.extractedBy === "final_docs_pack_check" ? B.docs : KIND_BONE[s.kind] ?? null;
  // The extractor's tag says which document it read ("pi" for a thread with a
  // PI attached); a subject such as "Full set of docs PO-14684" says how far
  // the thread has got. The later of the two wins.
  if (byKind === null) return bySubject;
  if (bySubject === null) return byKind;
  return Math.max(byKind, bySubject);
}

const ts = (iso?: string | null) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};

/** First readable ship date: booked ETD, else the ready date on the PO, production or PI. */
function shipDateOf(deal: Deal): string | null {
  const cands = [deal.booking?.etd, deal.po?.readyDate, deal.production?.readyDate, deal.pi?.readyDate];
  return cands.find((d): d is string => ts(d) !== null) ?? null;
}

/** "PO 8307", but "PO-000008588-1" stays as it is rather than "PO PO-000008588-1". */
const withPrefix = (prefix: string, no: string) => (new RegExp(`^${prefix}\\b`, "i").test(no) ? no : `${prefix} ${no}`);

/**
 * A buyer name fit for a row label: drops a postal address after the company
 * ("Loving Pets Corporation, 110 Melrich Road, …" → "Loving Pets Corporation")
 * and calms ALL-CAPS names to title case.
 */
/**
 * The factory's name. Some threads only name the factory by a person's email address;
 * then the PI's factory name is used, else the company's mail domain, never the address.
 */
function supplierName(deal: Deal): string {
  const named = dealSupplier(deal);
  const isMail = named.includes("@");
  if (named && !isMail) return named;
  if (deal.pi?.factory?.trim()) return deal.pi.factory.trim();
  return isMail ? named.split("@").pop()?.trim() || "" : "";
}

export function buyerDisplayName(raw: string): string {
  let n = raw.trim().replace(/\s+/g, " ").replace(/^M\/S\.?\s+/i, "");
  if (!n || /^\S+@\S+$/.test(n)) return n;
  const parts = n.split(/\s*,\s*/);
  if (parts.length > 2 || (parts.length === 2 && /\d/.test(parts[1]))) n = parts[0];
  if (n === n.toUpperCase() && /[A-Z]{4}/.test(n)) {
    n = n
      .toLowerCase()
      .replace(/(^|[\s(\-\/])([a-zà-ÿ])/g, (_, a: string, b: string) => a + b.toUpperCase())
      .replace(/\b([a-z])\./gi, (m) => m.toUpperCase())
      .replace(/\b(llc|llp|plc|usa|uk)\b/gi, (m) => m.toUpperCase());
  }
  return n;
}

const PREPAID_FREIGHT = /^(cif|cfr|cnf|c&f|cpt|cip|dap|dpu|ddp)/i;

/** A PO / PI number reduced to its digits and letters: "PO # G 2625086" → "G2625086". */
export function refKey(x?: string | null): string {
  return (x || "").toUpperCase().replace(/^(P\.?O\.?|P\.?I\.?)[\s#:.\-]*(NO\.?)?[\s#:.\-]*/, "").replace(/[^A-Z0-9]/g, "");
}

type DocRef = { side: CommercialDocument["side"]; doc: CommercialDocument; dealId: string; dealCode: string };
/** Every PO / PI / invoice read anywhere in the book, by its number. */
export type DocIndex = Map<string, DocRef[]>;

export function buildDocIndex(deals: Deal[]): DocIndex {
  const idx: DocIndex = new Map();
  for (const d of deals) {
    const docs = [...(d.commercialDocs || []), d.po, d.pi].filter((x): x is CommercialDocument => Boolean(x));
    const seen = new Set<CommercialDocument>();
    for (const doc of docs) {
      if (seen.has(doc) || !doc.totalAmount || !doc.docNumber) continue;
      seen.add(doc);
      const k = refKey(doc.docNumber);
      if (k.length < 3) continue;
      const list = idx.get(k) || [];
      if (!list.some((r) => r.doc.totalAmount === doc.totalAmount && r.side === doc.side)) list.push({ side: doc.side, doc, dealId: d.id, dealCode: d.code });
      idx.set(k, list);
    }
  }
  return idx;
}

/**
 * The buyer or factory total for an order when its own thread has none: the
 * documents elsewhere in the book whose number is one of the PO numbers this
 * thread quotes (a booking thread names "PO G2625086 (8937)"; the PI for
 * G2625086 sits in another thread). One document per referenced number.
 */
function fromOtherThreads(deal: Deal, side: "buyer" | "factory", idx?: DocIndex): { amount: number; note: string } | null {
  if (!idx) return null;
  const refs = new Set([...(deal.mailboxPoNumbers || []), deal.po?.docNumber, deal.pi?.docNumber].map(refKey).filter((k) => k.length >= 3));
  let amount = 0;
  const used: string[] = [];
  for (const k of refs) {
    const hit = (idx.get(k) || []).find((r) => r.side === side && r.dealId !== deal.id);
    if (!hit) continue;
    amount += hit.doc.totalAmount || 0;
    used.push(`${hit.doc.docType.toUpperCase()} ${hit.doc.docNumber} (${hit.dealCode})`);
  }
  return amount ? { amount, note: `${side === "buyer" ? "Buyer PO" : "Factory PI"} from ${used.join(", ")}` } : null;
}

function marginOf(deal: Deal, value: number, ctx?: MarginContext): OrderMargin | null {
  if (dealCommercialModel(deal) === "trader_principal") {
    const notes: string[] = [];
    let sell = deal.po?.totalAmount || 0;
    let buy = deal.pi?.totalAmount || 0;
    if (!sell) {
      const f = fromOtherThreads(deal, "buyer", ctx?.docs);
      if (f) {
        sell = f.amount;
        notes.push(f.note);
      }
    }
    if (!buy) {
      const f = fromOtherThreads(deal, "factory", ctx?.docs);
      if (f) {
        buy = f.amount;
        notes.push(f.note);
      }
    }
    const incoterm = deal.po?.incoterm || "";
    // Freight is ours to pay only when we sell on C/D terms.
    const freight = PREPAID_FREIGHT.test(incoterm) ? deal.freightDoc?.totalAmount || 0 : 0;
    const lines: NonNullable<OrderMargin["lines"]> = [];
    const buyLines = new Map((deal.pi?.lines || []).filter((l) => l.itemCode).map((l) => [l.itemCode!.trim().toLowerCase(), l]));
    for (const l of deal.po?.lines || []) {
      const b = l.itemCode ? buyLines.get(l.itemCode.trim().toLowerCase()) : undefined;
      if (!b || !l.unitPrice || !b.unitPrice) continue;
      const qty = l.qty || b.qty || 0;
      lines.push({ code: l.itemCode!, desc: l.description || b.description || "", qty, sell: l.unitPrice * qty, buy: b.unitPrice * qty });
    }
    if (sell && buy) {
      const amount = sell - buy - freight;
      return { kind: "trader", amount, pct: (amount / sell) * 100, missing: null, sell, buy, freight, lines, notes };
    }
    if (sell || buy) return { kind: "trader", amount: 0, pct: 0, missing: sell ? "Factory PI amount" : "Buyer PO amount", sell, buy, freight, lines, notes };
    return null;
  }
  // Agency, in order of trust:
  //   1. this PO's own row in a commission sheet or commission invoice from the mail
  //   2. the rate this buyer pays on its other POs in those files
  //   3. the commission checklist's amount
  //   4. the buyer's saved rate, else the 5% default (Agency commissions page rule)
  // (economics.agencyCommissionUsd is not used: the mapper sets it to 5% of value.)
  const rows = commissionRowsFor(deal, ctx?.commissions);
  if (rows.length) {
    const withValue = rows.filter((r) => r.valueUsd > 0);
    const base = withValue.reduce((t, r) => t + r.valueUsd, 0);
    const amount = withValue.reduce((t, r) => t + (r.realCommissionUsd ?? r.commissionUsd), 0);
    const pct = base ? (withValue.reduce((t, r) => t + r.commissionUsd, 0) / base) * 100 : rows[0].ratePct;
    const files = [...new Set(rows.map((r) => r.file))];
    const status = [...new Set(rows.map((r) => r.status).filter(Boolean))];
    return {
      kind: "agency",
      amount: base ? amount : ((value || 0) * pct) / 100,
      pct,
      missing: null,
      sell: base || value,
      source: "real",
      commissionRows: rows,
      notes: [
        `Real commission from ${rows[0].kind === "invoice" ? "commission invoice" : "commission sheet"} ${files.join(", ")}${status.length ? ` (${status.join("; ")})` : ""}`,
      ],
    };
  }
  const buyerRate = ctx?.buyerRate;
  if (buyerRate && value) {
    return {
      kind: "agency",
      amount: (value * buyerRate.pct) / 100,
      pct: buyerRate.pct,
      missing: null,
      sell: value,
      source: "buyer",
      notes: [`This PO is not on a commission sheet yet: the buyer's ${buyerRate.pct}% from ${buyerRate.pos} other POs in ${buyerRate.files.join(", ")}`],
    };
  }
  const read = deal.commission?.amount || 0;
  if (read) {
    const v = deal.economics?.commercialValueUsd || value;
    return { kind: "agency", amount: read, pct: v ? (read / v) * 100 : 0, missing: null, sell: v, source: "read" };
  }
  const o = agencyCommissionForDeal(deal, ctx?.rates || []);
  const base = o.commercialValueUsd || value;
  if (!base || o.pct === null) return null;
  // The Agency commissions page seeds every buyer with "Default 5%": that is still an assumption.
  const assumedRate = o.defaulted || (ctx?.rates || []).find((r) => r.buyerKey === o.buyerKey)?.notes === SEEDED_RATE_NOTE;
  return {
    kind: "agency",
    amount: o.commercialValueUsd ? o.commissionUsd : Math.round(base * o.pct) / 100,
    pct: o.pct,
    missing: null,
    sell: base,
    defaultRate: assumedRate,
    source: assumedRate ? "default" : "saved",
    notes: [assumedRate ? `No commission sheet or invoice for this buyer: the ${o.pct}% default applies` : `Saved rate for this buyer: ${o.pct}%`],
  };
}

/** Commission rows (sheets, invoices) for any PO number this order carries. */
function commissionRowsFor(deal: Deal, book?: CommissionIndex): CommissionEntry[] {
  if (!book?.size) return [];
  const refs = new Set([...(deal.mailboxPoNumbers || []), deal.po?.docNumber, deal.pi?.docNumber].map(refKey).filter((k) => k.length >= 3));
  const out: CommissionEntry[] = [];
  for (const k of refs) out.push(...(book.get(k) || []));
  return out;
}

/** Commission rows by PO key. */
export type CommissionIndex = Map<string, CommissionEntry[]>;

export function buildCommissionIndex(entries: CommissionEntry[]): CommissionIndex {
  const idx: CommissionIndex = new Map();
  for (const e of entries) {
    if (e.poKey.length < 3) continue;
    idx.set(e.poKey, [...(idx.get(e.poKey) || []), e]);
  }
  return idx;
}

/** A buyer's own rate, when its POs in the commission files agree on one (within 0.1 point). */
type BuyerRate = { pct: number; pos: number; files: string[] };

function agreedRate(rows: CommissionEntry[]): BuyerRate | null {
  if (!rows.length) return null;
  const rates = rows.map((r) => r.ratePct).sort((a, b) => a - b);
  const median = rates[Math.floor(rates.length / 2)];
  if (rates.some((r) => Math.abs(r - median) > 0.1)) return null;
  return { pct: Math.round(median * 100) / 100, pos: new Set(rows.map((r) => r.poKey)).size, files: [...new Set(rows.map((r) => r.file))].slice(0, 3) };
}

const SEEDED_RATE_NOTE = `Default ${DEFAULT_AGENCY_COMMISSION_PCT}%`;

export type MarginContext = {
  docs?: DocIndex;
  rates?: BuyerCommissionRate[];
  commissions?: CommissionIndex;
  buyerRate?: BuyerRate | null;
  /** Stages confirmed by hand for this order, by stage key. */
  steps?: Record<string, StepRecord>;
};

export function buildOrderFish(deal: Deal, now = Date.now(), ctx?: MarginContext): OrderFish {
  const bySource: SourceMessage[][] = BONES.map(() => []);
  const preOrder: SourceMessage[] = [];
  for (const s of deal.sources || []) {
    const b = stageOfSource(s);
    if (b === PRE) preOrder.push(s);
    else if (b !== null) bySource[b].push(s);
  }
  for (const list of bySource) list.sort((a, z) => (a.receivedAt || "").localeCompare(z.receivedAt || ""));

  // Where the order is: the later of the agent's stage and the latest stage the mail talks about.
  const lastEvidenced = bySource.reduce((m, l, i) => (l.length ? i : m), -1);
  const paid = deal.payment?.status === "paid";
  // A payment that is overdue means the order has reached the payment stage.
  const overdue = deal.payment?.status === "overdue" || Boolean(deal.paymentSchedule?.checkpoints?.some((c) => c.side === "buyer" && c.status === "overdue"));
  const steps = ctx?.steps || {};
  // A stage confirmed done by hand means the order is past it.
  const confirmedPast = BONES.reduce((m, b, i) => (steps[b.key] ? i + 1 : m), 0);
  const current = paid ? BONES.length : Math.max(boneOfStage(deal.stage), lastEvidenced, overdue ? B.payment : 0, confirmedPast, 0);

  const starts = BONES.map((b, i) => {
    const cands = bySource[i].map((s) => ts(s.receivedAt)).filter((t): t is number => t !== null);
    if (b.key === "order") {
      for (const d of [deal.pi?.sentAt, deal.po?.sentAt]) {
        const t = ts(d);
        if (t !== null) cands.push(t);
      }
    }
    // A date confirmed by hand stands in when no email dates the stage.
    if (!cands.length && steps[b.key]?.status === "done") {
      const t = ts(steps[b.key]!.date);
      if (t !== null) cands.push(t);
    }
    return cands.length ? Math.min(...cands) : null;
  });

  // The current stage runs until the order's latest mail, not until today: a
  // quiet thread means the stage is unrecorded, not that it is still running.
  const lastSeen = Math.min(now, ts(dealLastActivity(deal)) ?? now);

  const bones: Bone[] = BONES.map((def, i) => {
    const state: BoneState = i < current ? "done" : i === current ? "now" : "future";
    const start = starts[i];
    let days: number | null = null;
    if (start !== null && state !== "future") {
      const nextStart = starts.slice(i + 1).find((t): t is number => t !== null && t >= start) ?? null;
      const end = state === "done" ? nextStart : lastSeen;
      if (end !== null) days = Math.max(0, Math.round((end - start) / DAY));
    }
    const n = bySource[i].length;
    const confirmed = steps[def.key];
    const evidence: Evidence =
      state === "future" ? "none" : n ? "clip" : confirmed ? "hand" : state === "done" ? "inferred" : "missing";
    const flags: string[] = [];
    if (i === B.order && deal.discrepancy && !deal.discrepancy.aligned && deal.discrepancy.mismatches?.length) {
      const k = deal.discrepancy.mismatches.length;
      flags.push(`PI and PO differ on ${k} point${k > 1 ? "s" : ""}`);
    }
    if (i === B.production && state !== "future") {
      if (deal.production?.blockers?.length) flags.push(...deal.production.blockers.slice(0, 3));
      if (/fail|reject|not ok/i.test(deal.inspection?.overall || "")) flags.push("Inspection failed");
    }
    // A thread usually carries one document (a BL draft, an invoice), so the
    // pack reads as incomplete until late; it is a problem only once the
    // order has moved on to payment without the full set.
    if (i === B.docs && current > B.docs && current < BONES.length && deal.docsPack?.missing?.length) {
      flags.push(`${deal.docsPack.missing.length} document${deal.docsPack.missing.length > 1 ? "s" : ""} missing`);
    }
    if (i === B.payment && overdue) {
      flags.push("Payment overdue");
    }
    return {
      def,
      index: i,
      state,
      start: start !== null ? new Date(start).toISOString() : null,
      days,
      over: days !== null && days > def.sla,
      evidence,
      sources: bySource[i],
      flags,
      confirmed,
    };
  });

  const poNo = deal.po?.docNumber || cleanPoNumbers(deal.mailboxPoNumbers)[0] || null;
  const piNo = deal.pi?.docNumber || null;
  const shipDate = shipDateOf(deal);
  const shipT = ts(shipDate);
  const shipped = current > B.booking || ["in_waters", "about_to_arrive", "arrived"].includes(deal.booking?.shipmentStatus || "");
  const lateDays = shipT !== null && !shipped ? Math.floor((now - shipT) / DAY) : 0;

  const own = deal.po?.totalAmount || dealValueUsd(deal) || deal.economics?.commercialValueUsd || 0;
  // A booking or documents thread names its PO but rarely its amount: take it
  // from the PO (else the PI) read in another thread.
  const elsewhere = own ? null : fromOtherThreads(deal, "buyer", ctx?.docs) || fromOtherThreads(deal, "factory", ctx?.docs);
  const value = own || elsewhere?.amount || 0;
  const valueNote = elsewhere?.note.replace(/^(Buyer PO|Factory PI) from/, "Value from") || null;
  const currency = (deal.po?.totalAmount ? deal.po?.currency : null) || "USD";
  const incoterm = deal.po?.incoterm || deal.pi?.incoterm || "";
  const margin = marginOf(deal, value, ctx);

  const exceptions: string[] = [];
  if (lateDays > 0) exceptions.push(`Ship date passed ${lateDays} d ago`);
  for (const b of bones) {
    if (b.state === "now" && b.over) exceptions.push(`${b.def.label}: ${b.days} d vs ${b.def.sla}`);
    if (b.evidence === "missing") exceptions.push(`${b.def.label}: no mail yet`);
    exceptions.push(...b.flags.map((f) => `${b.def.label}: ${f}`));
  }
  if (margin?.missing) exceptions.push(`Margin: ${margin.missing} missing`);
  else if (margin?.kind === "trader" && margin.pct < MARGIN_FLOOR_PCT) exceptions.push(`Margin ${margin.pct.toFixed(1)}%, below ${MARGIN_FLOOR_PCT}%`);

  return {
    deal,
    po: poNo,
    pi: piNo,
    label: poNo ? withPrefix("PO", poNo) : piNo ? withPrefix("PI", piNo) : deal.code,
    supplier: buyerDisplayName(supplierName(deal)),
    bones,
    current,
    preOrder,
    orderDate: starts[B.order] !== null ? new Date(starts[B.order]!).toISOString() : null,
    shipDate,
    lateDays,
    value,
    valueNote,
    currency,
    incoterm,
    margin,
    exceptions,
  };
}

const NO_BUYER = "~none";
const LEGAL = /\b(ltd|limited|inc|llc|llp|corp|corporation|co|company|pvt|private|plc|gmbh|sa|srl|bv|pty)\b\.?/g;
const GENERIC = /(products|group|international|internacional|global|trading|imports|exports|enterprises|industries)$/;
/** Mexican company forms: "S.A. de C.V.", "S. de R.L. de C.V." */
const MX_FORM = /\bs\.?\s*(a\.?|de\s*r\.?\s*l\.?)\s*de\s*c\.?\s*v\.?/g;
const FREEMAIL = /^(gmail|yahoo|hotmail|outlook|live|icloud|aol|rediffmail|protonmail)$/;
const TAIL = /\s*\b(rfc|r\.f\.c\.|tax id|gstin|vat no|avenida|av\.|calle|street|road)\b.*$/;
/** "Mexicos De Rl De Cv": the S of S. de R.L. glued to the previous word. */
const MX_FORM_GLUED = /s?\s+de\s+r\.?\s*l\.?\s+de\s+c\.?\s*v\.?\b/g;
/** Not a buyer: "Not specified (possibly WALDOS", "Unknown", "N/A". */
const PLACEHOLDER = /^(not specified|unknown|n\/?a\b|none|tbc|tbd)/i;
const NAME_STOPWORDS = new Set(["de", "del", "la", "el", "of", "the", "and", "y"]);

/** Union-find over buyer keys. */
class KeyUnion {
  private parent = new Map<string, string>();
  find(k: string): string {
    const p = this.parent.get(k);
    if (!p || p === k) return k;
    const root = this.find(p);
    this.parent.set(k, root);
    return root;
  }
  /** b joins a's family; a's root stays the root. */
  join(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(rb, ra);
  }
}

/** "W.D.M., Mexico" → "wdm"; null when the name does not start with an acronym. */
function acronymOf(name: string): string | null {
  const m = /^\s*((?:[A-Za-z]\.\s*){2,5})/.exec(name);
  return m ? m[1].replace(/[^a-z]/gi, "").toLowerCase() : null;
}

/** "Distribuidora WDM S de RL de CV" → "wdm": a 3–4 letter word that is not a word we know. */
function tokenAcronymOf(name: string): string | null {
  for (const w of name.split(/[^A-Za-z]+/)) {
    if (w.length < 3 || w.length > 4 || NAME_STOPWORDS.has(w.toLowerCase())) continue;
    if (/^(ltd|llc|inc|corp|pvt|plc|gmbh|srl|sas|usa|pets?|home|food|arts?|toys?|the|and|cage|bowl|good)$/i.test(w)) continue;
    if (/[aeiou]/i.test(w) && w !== w.toUpperCase()) continue; // "Mart", "Lbc" read as words unless written in capitals
    return w.toLowerCase();
  }
  return null;
}

/** Edit distance with transpositions (optimal string alignment). */
function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** "Waldos Dolar Mart De Mexico" → initials of the first n significant words. */
function initialsOf(name: string, n: number): string {
  const words = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^A-Za-z']+/)
    .filter((w) => w && !NAME_STOPWORDS.has(w.toLowerCase()));
  return words
    .slice(0, n)
    .map((w) => w[0].toLowerCase())
    .join("");
}

/** Customs brokers, forwarders and logistics agents: named as consignee or "buyer", never the buyer. */
const BROKER =
  /\b(aduanal|aduanero|aduanas?|customs?|logistics?|log[ií]stica|forwarders?|forwarding|freight|cargo|shipping|clearing|despacho|transitario|courier)\b/i;

export function isBrokerName(name: string): boolean {
  return BROKER.test(name.normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
}

/** The buyer's name on a thread: the first buyer-side name that is not a broker. */
function pickBuyerName(deal: Deal): { name: string; broker: string | null } {
  const candidates = [
    ...(deal.parties || []).filter((p) => p.role === "buyer").map((p) => (p.company || p.name || "").trim()),
    deal.po?.buyer || "",
    deal.po?.consignee || "",
  ]
    .map((n) => buyerDisplayName(n))
    .filter(Boolean);
  const real = candidates.find((n) => !isBrokerName(n));
  const broker = candidates.find((n) => isBrokerName(n)) || null;
  return { name: real || "", broker: real ? null : broker };
}

/**
 * One buyer per company, however the mail spells it:
 *   - name variants: a key that starts with another buyer's whole key ("waldosdolarmart…" → "waldos")
 *   - acronyms: "W.D.M., Mexico" → the one buyer whose name starts W… D… M…
 *   - email-only buyers: the company that buyer contacts at that domain write for
 *   - threads with no buyer: the buyer of the other threads on the same PO number,
 *     else of the other POs on the same commission sheet
 * Returns each deal's group key, the group names, and how a borrowed buyer was found.
 */
export function resolveBuyers(
  deals: Deal[],
  commissions?: CommissionIndex,
): { keyOf: Map<string, string>; nameOf: Map<string, string>; noteOf: Map<string, string> } {
  const raw = new Map<string, { key: string; name: string }>();
  const brokerOf = new Map<string, string>();
  for (const d of deals) {
    const { name, broker } = pickBuyerName(d);
    if (broker) brokerOf.set(d.id, broker);
    raw.set(d.id, { key: (!PLACEHOLDER.test(name) && buyerKey(name)) || NO_BUYER, name });
  }
  const names = new Map<string, Map<string, number>>(); // key → display name → orders
  for (const { key, name } of raw.values()) {
    if (key === NO_BUYER) continue;
    const m = names.get(key) || new Map<string, number>();
    m.set(name, (m.get(name) || 0) + 1);
    names.set(key, m);
  }
  const keys = [...names.keys()];
  const isEmailKey = (k: string) => [...(names.get(k)?.keys() || [])].every((n) => n.includes("@"));
  const u = new KeyUnion();

  // Name variants: the shortest whole key wins ("waldos" absorbs "waldosdolarmartdemexico";
  // "H.U.T. Internacional" absorbs "H.U.T. Internacional Lbc Panipat"), and one-letter typos
  // or a plural in a long name ("Shetlers" / "Shelter" / "Shetler Housewares").
  const fullOf = (k: string) => [...(names.get(k)?.keys() || [])].map((n) => buyerKey(n, false));
  const company = keys.filter((k) => !isEmailKey(k)).sort((a, b) => a.length - b.length);
  for (const a of company) {
    const stems = [a, ...fullOf(a)].filter((x) => x.length >= 5);
    for (const b of company) {
      if (b === a) continue;
      const bFull = [b, ...fullOf(b)];
      if (stems.some((st) => bFull.some((x) => x.startsWith(st)))) u.join(a, b);
      else if (a.length >= 10 && b.length >= 10 && editDistance(a, b) <= 2) u.join(a, b);
    }
  }

  // Acronyms: merge only when exactly one other buyer's initials match.
  for (const k of keys) {
    const acr = [...(names.get(k)?.keys() || [])].map((n) => acronymOf(n) || tokenAcronymOf(n)).find(Boolean);
    if (!acr) continue;
    const hits = new Set(
      keys
        .filter((o) => o !== k && !isEmailKey(o))
        .filter((o) => [...(names.get(o)?.keys() || [])].some((n) => !acronymOf(n) && initialsOf(n, acr.length) === acr))
        .map((o) => u.find(o)),
    );
    if (hits.size === 1) u.join([...hits][0], k);
  }

  // Email-only buyers: the company whose buyer contacts write from that domain.
  const domainVotes = new Map<string, Map<string, number>>();
  for (const d of deals) {
    const key = raw.get(d.id)!.key;
    if (key === NO_BUYER || isEmailKey(key)) continue;
    for (const p of d.parties || []) {
      const stem = p.role === "buyer" ? /@([a-z0-9.-]+)/i.exec(p.email || "")?.[1]?.split(".")[0]?.toLowerCase() : undefined;
      if (!stem || FREEMAIL.test(stem)) continue;
      const v = domainVotes.get(stem) || new Map<string, number>();
      v.set(u.find(key), (v.get(u.find(key)) || 0) + 1);
      domainVotes.set(stem, v);
    }
  }
  // …else the company whose orders carry the same PO numbers as this address's mail.
  const refsOfDeal = (d: Deal) =>
    new Set([...(d.mailboxPoNumbers || []), d.po?.docNumber, d.pi?.docNumber].map(refKey).filter((k) => k.length >= 4));
  const companyByRef = new Map<string, Map<string, number>>();
  for (const d of deals) {
    const key = raw.get(d.id)!.key;
    if (key === NO_BUYER || isEmailKey(key)) continue;
    for (const r of refsOfDeal(d)) {
      const v = companyByRef.get(r) || new Map<string, number>();
      v.set(u.find(key), (v.get(u.find(key)) || 0) + 1);
      companyByRef.set(r, v);
    }
  }
  for (const k of keys) {
    if (!isEmailKey(k)) continue;
    const votes = new Map(domainVotes.get(k) || []);
    if (!votes.size) {
      for (const d of deals) {
        if (raw.get(d.id)!.key !== k) continue;
        for (const r of refsOfDeal(d)) for (const [c, n] of companyByRef.get(r) || []) votes.set(c, (votes.get(c) || 0) + n);
      }
    }
    const best = votes.size ? [...votes].sort((a, b) => b[1] - a[1])[0] : null;
    if (best) u.join(best[0], k);
  }

  const keyOf = new Map<string, string>();
  for (const [id, { key }] of raw) keyOf.set(id, key === NO_BUYER ? NO_BUYER : u.find(key));

  // Threads with no buyer: borrow it from the same PO elsewhere, else from the same commission sheet.
  const noteOf = new Map<string, string>();
  const refsOf = (d: Deal) =>
    new Set([...(d.mailboxPoNumbers || []), d.po?.docNumber, d.pi?.docNumber].map(refKey).filter((k) => k.length >= 4));
  const byRef = new Map<string, Map<string, number>>();
  for (const d of deals) {
    const k = keyOf.get(d.id)!;
    if (k === NO_BUYER) continue;
    for (const r of refsOf(d)) {
      const v = byRef.get(r) || new Map<string, number>();
      v.set(k, (v.get(k) || 0) + 1);
      byRef.set(r, v);
    }
  }
  const byFile = new Map<string, Map<string, number>>();
  if (commissions?.size) {
    for (const d of deals) {
      const k = keyOf.get(d.id)!;
      if (k === NO_BUYER) continue;
      for (const row of commissionRowsFor(d, commissions)) {
        const v = byFile.get(row.file) || new Map<string, number>();
        v.set(k, (v.get(k) || 0) + 1);
        byFile.set(row.file, v);
      }
    }
  }
  // Booking and job numbers in subjects, for threads that never name a PO.
  const bookingTokens = (d: Deal) =>
    new Set(
      (d.sources || [])
        .flatMap((x) => (x.subject || "").toUpperCase().match(/\b(?:[A-Z]{0,4}\d{6,}[A-Z]?|DEL\/LAZ\/\d{4,}A?)\b/g) || [])
        .map((t) => t.replace(/A$/, "")),
    );
  const byBooking = new Map<string, Map<string, number>>();
  for (const d of deals) {
    const k = keyOf.get(d.id)!;
    if (k === NO_BUYER) continue;
    for (const t of bookingTokens(d)) {
      const v = byBooking.get(t) || new Map<string, number>();
      v.set(k, (v.get(k) || 0) + 1);
      byBooking.set(t, v);
    }
  }
  // A buyer's distinctive first word ("waldos", "buffalo"), when no other buyer shares it.
  const wordOwners = new Map<string, Set<string>>();
  for (const [k, m] of names) {
    for (const n of m.keys()) {
      if (n.includes("@")) continue;
      const w = n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/^the\s+/, "").replace(/'/g, "").split(/[^a-z]+/)[0];
      if (!w || w.length < 5 || GENERIC.test(w) || BROKER.test(w)) continue;
      wordOwners.set(w, (wordOwners.get(w) || new Set()).add(u.find(k)));
    }
  }
  const buyerWords = new Map([...wordOwners].filter(([, ks]) => ks.size === 1).map(([w, ks]) => [w, [...ks][0]]));
  const brokerNote = (id: string) => (brokerOf.has(id) ? `${brokerOf.get(id)} is the customs broker / consignee, not the buyer. ` : "");
  const top = (v?: Map<string, number>) => (v && v.size ? [...v].sort((a, b) => b[1] - a[1])[0][0] : null);
  for (const d of deals) {
    if (keyOf.get(d.id) !== NO_BUYER) continue;
    const refVotes = new Map<string, number>();
    for (const r of refsOf(d)) for (const [k, n] of byRef.get(r) || []) refVotes.set(k, (refVotes.get(k) || 0) + n);
    const fromRef = top(refVotes);
    if (fromRef) {
      keyOf.set(d.id, fromRef);
      noteOf.set(d.id, `${brokerNote(d.id)}Buyer from the other mail on this PO number`);
      continue;
    }
    const rows = commissionRowsFor(d, commissions);
    const fileVotes = new Map<string, number>();
    for (const row of rows) for (const [k, n] of byFile.get(row.file) || []) fileVotes.set(k, (fileVotes.get(k) || 0) + n);
    const fromFile = top(fileVotes);
    if (fromFile) {
      keyOf.set(d.id, fromFile);
      noteOf.set(d.id, `${brokerNote(d.id)}Buyer from the commission sheet ${rows[0].file}, where this PO is listed with that buyer's other orders`);
      continue;
    }
    // Same booking / job number in the subject as another buyer's mail ("Booking No. 102600101804", "DEL/LAZ/10870").
    const bkVotes = new Map<string, number>();
    for (const t of bookingTokens(d)) for (const [k, n] of byBooking.get(t) || []) bkVotes.set(k, (bkVotes.get(k) || 0) + n);
    const fromBooking = top(bkVotes);
    if (fromBooking) {
      keyOf.set(d.id, fromBooking);
      noteOf.set(d.id, `${brokerNote(d.id)}Buyer from other mail with the same booking number`);
      continue;
    }
    // The buyer's own name in the subject ("NEW AIR SHIPMENT // DEL to LHR // BUFFALO").
    const subject = (d.sources || []).map((x) => x.subject || "").join(" ").toLowerCase();
    const named = [...buyerWords].filter(([w]) => new RegExp(`\\b${w}\\b`).test(subject)).map(([, k]) => k);
    if (new Set(named).size === 1) {
      keyOf.set(d.id, named[0]);
      noteOf.set(d.id, `${brokerNote(d.id)}Buyer named in the mail subject`);
      continue;
    }
    if (brokerOf.has(d.id)) noteOf.set(d.id, `${brokerNote(d.id)}No buyer named in this mail yet`);
  }

  // Group name: the company name used on the most orders in the family (an address-free one if possible).
  const familyNames = new Map<string, Map<string, number>>();
  for (const [k, m] of names) {
    const root = u.find(k);
    const f = familyNames.get(root) || new Map<string, number>();
    for (const [n, c] of m) f.set(n, (f.get(n) || 0) + c);
    familyNames.set(root, f);
  }
  const nameOf = new Map<string, string>();
  for (const [root, f] of familyNames) {
    const ranked = [...f].sort(
      (a, b) =>
        Number(a[0].includes("@")) - Number(b[0].includes("@")) ||
        Number(TAIL.test(a[0].toLowerCase())) - Number(TAIL.test(b[0].toLowerCase())) ||
        b[1] - a[1] ||
        a[0].length - b[0].length,
    );
    nameOf.set(root, ranked[0][0]);
  }
  return { keyOf, nameOf, noteOf };
}

/**
 * One key per buyer, so "angela@petrageousdesigns.com" and "PETRAGEOUS Designs
 * Ltd." land in the same group: an email becomes its domain's name, a company
 * name loses its legal suffix, and both drop a trailing generic word.
 */
export function buyerKey(name: string, trimGeneric = true): string {
  let n = name.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (!n) return "";
  // "TowerStar Pets, LLC DBA - Neater Pets": the trading name is the buyer.
  const dba = /\bd\.?b\.?a\.?\b[\s:\-]*(.+)$/.exec(n);
  if (dba && !/@/.test(n)) n = dba[1];
  const email = n.match(/@([a-z0-9.-]+)/);
  if (email) {
    const stem = email[1].split(".")[0];
    // A personal mailbox says nothing about the company: keep the address itself.
    if (FREEMAIL.test(stem)) return n.replace(/[^a-z0-9@.]+/g, "");
    // "thepetdimension.com" is the company "The Pet Dimension": names drop a leading "the" too.
    n = stem.replace(/^the(?=[a-z]{4})/, "");
  } else {
    // Tax ids and addresses glued to the name: "… S. de R.L. de C.V. RFC: WDM-990126-350 Avenida …"
    n = n.replace(TAIL, "");
    n = n.replace(/^m\/s\.?\s+/, "").replace(/^the\s+/, "").replace(MX_FORM, " ").replace(MX_FORM_GLUED, " ").replace(LEGAL, " ").replace(/\bl\.\s*p\.?/g, " ");
  }
  n = n.replace(/[^a-z0-9]+/g, "");
  if (!trimGeneric) return n;
  const trimmed = n.replace(GENERIC, "");
  return trimmed.length >= 3 ? trimmed : n;
}

/** Live, in-year orders grouped by buyer: most exceptions first, then most orders. */
export function groupByBuyer(
  deals: Deal[],
  now = Date.now(),
  rates: BuyerCommissionRate[] = [],
  commissionEntries: CommissionEntry[] = [],
  stepRecords: StepRecords = {},
): BuyerGroup[] {
  const groups = new Map<string, BuyerGroup>();
  const commissions = buildCommissionIndex(commissionEntries);
  const ctx: MarginContext = { docs: buildDocIndex(deals), rates, commissions };
  const buyers = resolveBuyers(deals, commissions);
  const keyOf = (deal: Deal) => buyers.keyOf.get(deal.id) || NO_BUYER;
  // Each buyer's rate from the commission files, learned from its POs that are on them.
  const rowsByBuyer = new Map<string, CommissionEntry[]>();
  for (const deal of deals) {
    if (dealCommercialModel(deal) === "trader_principal") continue;
    const rows = commissionRowsFor(deal, commissions);
    if (rows.length && keyOf(deal) !== NO_BUYER) rowsByBuyer.set(keyOf(deal), [...(rowsByBuyer.get(keyOf(deal)) || []), ...rows]);
  }
  const buyerRates = new Map([...rowsByBuyer].map(([k, rows]) => [k, agreedRate(rows)]));
  for (const deal of deals) {
    const last = ts(dealLastActivity(deal));
    // Dead for 6 months (which also covers anything outside the one-year view): hidden, not deleted.
    if (last !== null && now - last > Math.min(VIEW_DAYS, DEAD_DAYS) * DAY) continue;
    const key = keyOf(deal);
    let g = groups.get(key);
    if (!g) {
      g = { key, name: (key !== NO_BUYER && buyers.nameOf.get(key)) || "Buyer not in the mail yet", orders: [], value: 0, exceptions: 0, nextShip: null };
      groups.set(key, g);
    }
    const fish = buildOrderFish(deal, now, {
      ...ctx,
      buyerRate: key === NO_BUYER ? null : buyerRates.get(key) || null,
      steps: stepRecords[stepKeyOf(deal)],
    });
    const note = buyers.noteOf.get(deal.id);
    if (note) fish.buyerNote = note;
    g.orders.push(fish);
    g.value += fish.currency === "USD" ? fish.value : 0;
    if (fish.exceptions.length) g.exceptions += 1;
    // Next ship = the earliest ship date still ahead; passed ones show as late on the order.
    const shipT = ts(fish.shipDate);
    if (fish.shipDate && shipT !== null && shipT >= now - DAY && fish.current < BONES.length && (!g.nextShip || fish.shipDate < g.nextShip)) g.nextShip = fish.shipDate;
  }
  for (const g of groups.values()) {
    g.orders.sort((a, b) => (a.shipDate || "9999").localeCompare(b.shipDate || "9999"));
  }
  return [...groups.values()].sort(
    (a, b) =>
      Number(a.key === NO_BUYER) - Number(b.key === NO_BUYER) ||
      b.exceptions - a.exceptions || b.orders.length - a.orders.length || a.name.localeCompare(b.name),
  );
}
