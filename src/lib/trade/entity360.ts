/**
 * Customer 360 / Vendor 360 / Employee 360: one place per buyer, factory or team member with every
 * deal they are on, the money, the open warnings, and the Agency (SNSPL) vs Trader (Global Praise)
 * split. Pure: works on the hydrated mailbox book the browser already holds.
 *
 * Names in the mail are messy ("WALDOS", "Waldo's Dolar Mart de Mexico, S. de R.L. de C.V.",
 * the same name with its address after a comma), so parties are grouped by a normalised key.
 */
import { dealCommercialModel, type CommercialModel } from "@/lib/trade/commercialModel";
import { isTraderParty } from "@/lib/trade/documentSide";
import { collectEarlyWarnings, type EarlyWarning } from "@/lib/trade/earlyWarnings";
import { shortDealHref, shortDealKey } from "@/lib/trade/dealLink";
import type { Deal, DealStage, PaymentScheduleSide } from "@/types/trade";

export type PartyKind = "customer" | "vendor";

/** Which side of the deal a 360 looks at: customers pay us / the factory (buyer), vendors get paid (factory). */
export const PARTY_ROLE: Record<PartyKind, "buyer" | "factory"> = { customer: "buyer", vendor: "factory" };
const PARTY_SIDE: Record<PartyKind, PaymentScheduleSide> = { customer: "buyer", vendor: "factory" };

/** Legal-form and filler words that do not tell two companies apart. */
const NOISE = new Set([
  "pvt", "private", "ltd", "limited", "llc", "inc", "incorporated", "corp", "corporation", "co", "company",
  "plc", "gmbh", "srl", "sapi", "dba", "the", "de", "rl", "cv", "sa", "ms", "and",
]);

/** Our own entities: never a customer or a vendor. */
const SELF_RE = /\b(?:savvy\s*net|snspl)\b/i;

/** Placeholders the extractor writes when no name was found. */
const UNKNOWN_RE = /^\s*(?:not\b|unknown|unspecified|n\/?a\b|none\b|tbd\b|tba\b|buyer\b|factory\b|supplier\b|vendor\b|customer\b)/i;

export function isSelfParty(name: string) {
  return isTraderParty(name) || SELF_RE.test(name);
}

/** Words too common to name a company on their own ("Grupo Vizion", "Golden Terry Towel"). */
const GENERIC = new Set([
  "grupo", "group", "shri", "shree", "global", "international", "india", "indian", "asia", "euro", "royal",
  "golden", "super", "star", "united", "home", "homes", "best", "first", "prime", "classic", "modern", "general",
  "national", "universal", "importadora", "comercializadora", "distribuidora", "industrias", "industries",
  "exports", "export", "trading", "traders", "enterprises", "products", "foods", "food", "plastic", "plastics",
  "textiles", "info", "capital", "logistics", "logistica", "shipping", "consumer", "creative", "design", "designs",
]);

/** A bare email as the party name ("jerry@lovingpetsproducts.com") → its company domain ("lovingpetsproducts"). */
function emailCompany(raw: string): string | null {
  const m = raw.trim().match(/^[^\s@]+@([a-z0-9-]+)(?:\.[a-z0-9-]+)+$/i);
  if (!m || /^(?:gmail|yahoo|hotmail|outlook|live|icloud|rediffmail)$/i.test(m[1])) return null;
  return m[1].toLowerCase().replace(/^the(?=.{5})/, "");
}

/**
 * The company part of a name as the mail / extractor wrote it: no address, no "(likely, from the subject)"
 * commentary, only the first of "Waldos / Grupo Vizion".
 */
function companyHead(raw: string): string {
  return raw
    .split(/\n/)[0]
    .replace(/^\s*m\s*\/\s*s\.?\s+/i, "")
    .split(/\s\/\s|\/(?=[A-Z])/)[0]
    .replace(/\([^)]*\)?/g, " ")
    .split(",")[0]
    .replace(/\b(?:likely|implied|assumed|probably|possibly|based on|as per|not (?:fully )?(?:confirmed|stated)|unconfirmed)\b.*$/i, "")
    .replace(/\s(?:av\.?|avenida|plot|survey|calle|room|no\.?\s*\d)\b.*$/i, "")
    .replace(/\s\S*\d.*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function keyTokens(head: string): string[] {
  const plain = head
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[’'´`]/g, "")
    // "MEXICOS DE RL DE CV": the "S." of "S. de R.L." glued to the word before it.
    .replace(/s\s+de\s+r\.?\s*l\b/g, " s de rl");
  // Initials written apart ("Y.K.", "R.I.", "W.D.M.") are one word: "yk", "ri", "wdm".
  const tokens: string[] = [];
  let initials = false;
  for (const t of plain.split(/[^a-z0-9]+/).filter(Boolean)) {
    if (t.length === 1 && initials) tokens[tokens.length - 1] += t;
    else tokens.push(t);
    initials = t.length === 1;
  }
  const kept = tokens.filter((t) => t.length > 1 && !NOISE.has(t));
  return kept.length ? kept : tokens;
}

/**
 * The company a name belongs to: its distinctive first word when it has one ("waldos", "nirmal",
 * "ruparel"), else the whole name without legal form ("hutinternacional", "grupovizionlerma").
 */
export function partyKey(raw: string): string {
  const email = emailCompany(raw);
  const tokens = email ? [email] : keyTokens(companyHead(raw));
  const first = tokens[0] || "";
  if (!email && tokens.length > 1 && first.length >= 5 && !GENERIC.has(first)) return first;
  return tokens.join("");
}

/** A readable display name: the company part, with ALL-CAPS turned to Title Case. */
export function partyLabel(raw: string): string {
  if (emailCompany(raw)) return raw.trim().toLowerCase().split("@")[1];
  const head = (companyHead(raw) || raw.split(/[\n,]/)[0].trim())
    // Mexican legal form ("S. de R.L. de C.V.", "SA de CV") reads as noise in a list.
    .replace(/\s+s\.?\s*(?:a\.?\s*)?(?:p\.?\s*i\.?\s*)?de\s+(?:r\.?\s*l|c\.?\s*v)\b.*$/i, "")
    .replace(/(\S)s\s+de\s+r\.?\s*l\b.*$/i, "$1")
    .trim();
  if (head !== head.toUpperCase()) return head;
  return head.toLowerCase().replace(/(^|[\s(\-/.&])([a-z])/g, (_m, pre: string, c: string) => pre + c.toUpperCase());
}

export type MoneySide = {
  /** Sum of installments not yet received (not waived). */
  outstandingUsd: number;
  overdueUsd: number;
  receivedUsd: number;
  /** The next installment date still to come (YYYY-MM-DD). */
  nextDue: string | null;
};

export type BookSlice = {
  model: CommercialModel;
  deals: number;
  active: number;
  orderValueUsd: number;
  buyer: MoneySide;
  factory: MoneySide;
};

export type EntityMetrics = {
  deals: Deal[];
  total: number;
  active: number;
  closed: number;
  /** Order value of deals not closed. */
  openValueUsd: number;
  lifetimeValueUsd: number;
  /** Customer: what buyers still owe. Vendor: what is still to be paid to the factory. Employee: both. */
  buyer: MoneySide;
  factory: MoneySide;
  books: Record<CommercialModel, BookSlice>;
  stages: { stage: DealStage; count: number }[];
  lastActivity: string | null;
  warnings: EarlyWarning[];
  critical: number;
};

const EMPTY_MONEY = (): MoneySide => ({ outstandingUsd: 0, overdueUsd: 0, receivedUsd: 0, nextDue: null });

function isoDay(stamp?: string | null) {
  if (!stamp) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(stamp)) return stamp.slice(0, 10);
  const t = Date.parse(stamp);
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
}

/** The newest mail or event on the deal (falls back to updatedAt). */
export function dealLastActivity(d: Deal): string | null {
  let best: string | null = null;
  for (const s of d.sources || []) {
    const x = isoDay(s.receivedAt);
    if (x && (!best || x > best)) best = x;
  }
  for (const t of d.timeline || []) {
    const x = isoDay(t.at);
    if (x && (!best || x > best)) best = x;
  }
  return best || isoDay(d.updatedAt);
}

export function dealValueUsd(d: Deal) {
  return d.paymentSchedule?.orderValueUsd || 0;
}

function addMoney(m: MoneySide, d: Deal, side: PaymentScheduleSide, today: string) {
  for (const c of d.paymentSchedule?.checkpoints || []) {
    if (c.side !== side || c.status === "waived") continue;
    const amt = c.amountUsd || 0;
    if (c.status === "received") {
      m.receivedUsd += amt;
      continue;
    }
    m.outstandingUsd += amt;
    const due = isoDay(c.dueDate);
    if (c.status === "overdue" || (due && due < today)) m.overdueUsd += amt;
    else if (due && (!m.nextDue || due < m.nextDue)) m.nextDue = due;
  }
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

/** Every figure a 360 shows, for one set of deals. */
export function entityMetrics(deals: Deal[], opts?: { warnings?: boolean }): EntityMetrics {
  const day = today();
  const buyer = EMPTY_MONEY();
  const factory = EMPTY_MONEY();
  const books: Record<CommercialModel, BookSlice> = {
    agency_commission: { model: "agency_commission", deals: 0, active: 0, orderValueUsd: 0, buyer: EMPTY_MONEY(), factory: EMPTY_MONEY() },
    trader_principal: { model: "trader_principal", deals: 0, active: 0, orderValueUsd: 0, buyer: EMPTY_MONEY(), factory: EMPTY_MONEY() },
  };
  const stageCount = new Map<DealStage, number>();
  let active = 0;
  let openValueUsd = 0;
  let lifetimeValueUsd = 0;
  let lastActivity: string | null = null;
  for (const d of deals) {
    const open = d.stage !== "closed";
    const value = dealValueUsd(d);
    lifetimeValueUsd += value;
    if (open) {
      active += 1;
      openValueUsd += value;
    }
    addMoney(buyer, d, "buyer", day);
    addMoney(factory, d, "factory", day);
    const b = books[dealCommercialModel(d)];
    b.deals += 1;
    if (open) b.active += 1;
    b.orderValueUsd += value;
    addMoney(b.buyer, d, "buyer", day);
    addMoney(b.factory, d, "factory", day);
    stageCount.set(d.stage, (stageCount.get(d.stage) || 0) + 1);
    const last = dealLastActivity(d);
    if (last && (!lastActivity || last > lastActivity)) lastActivity = last;
  }
  const warnings = opts?.warnings === false ? [] : collectEarlyWarnings(deals);
  return {
    deals,
    total: deals.length,
    active,
    closed: deals.length - active,
    openValueUsd,
    lifetimeValueUsd,
    buyer,
    factory,
    books,
    stages: [...stageCount].map(([stage, count]) => ({ stage, count })),
    lastActivity,
    warnings,
    critical: warnings.filter((w) => w.severity === "critical").length,
  };
}

/** The money side that matters for this kind of party. */
export function sideMoney(m: Pick<EntityMetrics, "buyer" | "factory">, kind: PartyKind): MoneySide {
  return PARTY_SIDE[kind] === "buyer" ? m.buyer : m.factory;
}

export type PartyEntry = {
  key: string;
  name: string;
  /** Other spellings seen in the mail, most used first. */
  aliases: string[];
  /** Every normalised key folded into this entry (links from a filtered list still resolve). */
  keys: string[];
  deals: Deal[];
};

function skipDeal(d: Deal) {
  return Boolean(d.portfolioSeed || d.showcase || d.id.startsWith("bob-"));
}

/**
 * Group the book's deals by buyer (customer) or factory (vendor). A short key that is the start of
 * longer keys on one chain ("waldos" → "waldosdolarmartmexico", "nirmal" → "nirmalpolyplast") joins them.
 */
export function buildPartyIndex(deals: Deal[], kind: PartyKind): PartyEntry[] {
  const role = PARTY_ROLE[kind];
  const byKey = new Map<string, { names: Map<string, number>; deals: Map<string, Deal>; keys: Set<string>; emailOnly: boolean }>();
  for (const d of deals) {
    if (skipDeal(d)) continue;
    for (const p of d.parties || []) {
      if (p.role !== role) continue;
      const raw = (p.company || p.name || "").trim();
      if (!raw || isSelfParty(raw) || UNKNOWN_RE.test(raw)) continue;
      const key = partyKey(raw);
      if (key.length < 3) continue;
      let g = byKey.get(key);
      if (!g) {
        g = { names: new Map(), deals: new Map(), keys: new Set([key]), emailOnly: true };
        byKey.set(key, g);
      }
      if (!emailCompany(raw)) g.emailOnly = false;
      const label = partyLabel(raw);
      g.names.set(label, (g.names.get(label) || 0) + 1);
      g.deals.set(d.id, d);
    }
  }
  // Fold short keys into the single longer key they start.
  const keys = [...byKey.keys()].sort((a, b) => a.length - b.length);
  for (const k of keys) {
    if (!byKey.has(k)) continue;
    const fromEmail = byKey.get(k)!.emailOnly;
    if (k.length < (fromEmail ? 3 : 5)) continue;
    const longer = keys
      .filter((o) => o !== k && o.length > k.length && o.startsWith(k) && byKey.has(o))
      .sort((a, b) => a.length - b.length);
    if (!longer.length) continue;
    // Only when the longer spellings are one chain ("waldosdolarmart" ⊂ "waldosdolarmartmexico"), not two companies.
    // A group known only from email addresses ("hut.com.mx") joins the biggest company it starts.
    const longest = longer[longer.length - 1];
    const chain = longer.every((o) => longest.startsWith(o));
    if (!chain && !fromEmail) continue;
    const target = chain ? longer[0] : [...longer].sort((a, b) => byKey.get(b)!.deals.size - byKey.get(a)!.deals.size)[0];
    const from = byKey.get(k)!;
    const into = byKey.get(target)!;
    for (const [n, c] of from.names) into.names.set(n, (into.names.get(n) || 0) + c);
    for (const [id, d] of from.deals) into.deals.set(id, d);
    for (const x of from.keys) into.keys.add(x);
    into.emailOnly &&= from.emailOnly;
    byKey.delete(k);
  }
  return [...byKey].map(([key, g]) => {
    // Domains from bare emails ("waldos.com") name the group only when nothing better was written.
    const isEmail = (n: string) => !/\s/.test(n) && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(n);
    const names = [...g.names]
      .sort((a, b) => Number(isEmail(a[0])) - Number(isEmail(b[0])) || b[1] - a[1] || a[0].length - b[0].length)
      .map(([n]) => n);
    return { key, name: names[0], aliases: names.slice(1), keys: [...g.keys], deals: [...g.deals.values()] };
  });
}

/** Counterparties on a set of deals: for a customer, its vendors; for a vendor, its customers. */
export function counterparties(deals: Deal[], kind: PartyKind) {
  const other: PartyKind = kind === "customer" ? "vendor" : "customer";
  return buildPartyIndex(deals, other)
    .map((e) => ({ key: e.key, name: e.name, deals: e.deals.length, kind: other }))
    .sort((a, b) => b.deals - a.deals);
}

export function partyHref(kind: PartyKind, key: string) {
  return `/${kind === "customer" ? "customers" : "vendors"}/${encodeURIComponent(key)}`;
}

/** Deal link + key the people index uses (mailboxSourceId, else id). */
export function dealLink(d: Deal) {
  return shortDealHref(d);
}
export function peopleKey(d: Deal) {
  return d.mailboxSourceId || d.id;
}
export { shortDealKey };

/** The entry a URL key points at: its own key, or any spelling folded into it. */
export function findParty(index: PartyEntry[], key: string) {
  return index.find((e) => e.key === key) || index.find((e) => e.keys.includes(key)) || null;
}
