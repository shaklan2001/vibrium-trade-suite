/**
 * Where deal overrides live (mail_records kind "deal_override", id = processed_deals id) and how
 * they reach the book: `withOverrides(rows)` puts each row's override on it before it is mapped.
 * Server only.
 */
import type { PaymentEntry } from "@/lib/mail/payments";
import { getMailStore, mailStoreConfigured } from "@/lib/mail/store";
import { applyPaymentOverride, type PaymentMatchOverride } from "./paymentOverride";
import type { ProcessedDealRow } from "./processedDealMapper";
import { OVERRIDE_FIELDS, cleanOverrideValue, isStage, type DealOverride, type OverrideField } from "./dealOverride";

// No cache across requests: each API route holds its own copy of this module, so a save in one route
// could not clear a cache in another. Concurrent loads (the book's pages) share one read.
let dealInflight: Promise<Map<string, DealOverride>> | null = null;
let payInflight: Promise<Map<string, PaymentMatchOverride>> | null = null;

function shared<T>(get: () => Promise<T> | null, set: (p: Promise<T> | null) => void, load: () => Promise<T>): Promise<T> {
  const running = get();
  if (running) return running;
  const p = load().finally(() => set(null));
  set(p);
  return p;
}

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

export class OverrideError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function isLive(ov: Partial<DealOverride> | undefined): ov is DealOverride {
  return Boolean(ov && (ov.stage || (ov.fields && Object.keys(ov.fields).length)));
}

/** Every deal override, by processed_deals id. Cleared overrides (empty records) are left out. */
export function loadDealOverrides(): Promise<Map<string, DealOverride>> {
  if (!mailStoreConfigured()) return Promise.resolve(new Map());
  return shared(
    () => dealInflight,
    (p) => (dealInflight = p),
    async () => {
      try {
        const recs = await getMailStore().listRecords({ kind: "deal_override", limit: 5000 });
        const byRow = new Map<string, DealOverride>();
        for (const r of recs) {
          const ov = r.data as Partial<DealOverride>;
          if (isLive(ov)) byRow.set(r.id, ov);
        }
        return byRow;
      } catch (err) {
        console.warn("[overrides] unavailable", err instanceof Error ? err.message : err);
        return new Map();
      }
    },
  );
}

/** Rows with their override attached, ready for mapProcessedDeal. */
export async function withOverrides<T extends ProcessedDealRow>(rows: T[]): Promise<T[]> {
  const byRow = await loadDealOverrides();
  if (!byRow.size) return rows;
  return rows.map((row) => (byRow.has(row.id) ? { ...row, overrides: byRow.get(row.id)! } : row));
}

export async function dealOverrideFor(rowId: string): Promise<DealOverride | null> {
  return (await loadDealOverrides()).get(rowId) ?? null;
}

/**
 * Save what a person set by hand on a deal.
 *   { fields: { poValue: 12000, … }, stage?: "booking" | null, by, note? }
 * A field sent empty (or null) goes back to what the agents read; `clear: true` drops every override.
 * The previous version is kept in `history`.
 */
export async function saveDealOverride(rowId: string, body: Record<string, unknown>): Promise<DealOverride | null> {
  if (!mailStoreConfigured()) throw new OverrideError("No database is connected.", 503);
  const by = clean(body.by, 80);
  if (!by) throw new OverrideError("Add your name so the team knows who changed it.", 400);
  const note = clean(body.note, 500) || null;
  const prev = await dealOverrideFor(rowId);
  const at = new Date().toISOString();
  const history = prev ? [...(prev.history || []), { fields: prev.fields, stage: prev.stage, by: prev.by, at: prev.at, note: prev.note }].slice(-10) : [];

  let next: DealOverride | null;
  if (body.clear === true) {
    next = null;
  } else {
    const fields: DealOverride["fields"] = { ...(prev?.fields || {}) };
    const sent = body.fields && typeof body.fields === "object" ? (body.fields as Record<string, unknown>) : {};
    for (const [k, v] of Object.entries(sent)) {
      if (!(OVERRIDE_FIELDS as readonly string[]).includes(k)) throw new OverrideError(`Unknown field: ${k}`, 400);
      const field = k as OverrideField;
      const value = cleanOverrideValue(field, v);
      if (value == null && v != null && v !== "") throw new OverrideError(`That ${field === "readyDate" ? "date" : field === "currency" ? "currency (3 letters)" : "figure"} does not look right.`, 400);
      if (value == null) delete fields[field];
      else fields[field] = value;
    }
    let stage = prev?.stage ?? null;
    if ("stage" in body) {
      if (body.stage == null || body.stage === "") stage = null;
      else if (isStage(body.stage)) stage = body.stage;
      else throw new OverrideError("Unknown stage.", 400);
    }
    next = Object.keys(fields).length || stage ? { fields, stage, by, at, note, history } : null;
  }

  const data = next ?? { fields: {}, stage: null, by, at, note, history, cleared: true };
  await getMailStore().upsertRecords([{ kind: "deal_override", id: rowId, dealKey: rowId, owner: by, data: data as unknown as Record<string, unknown>, createdAt: at }]);
  return next;
}

// ── Payment-to-PO match overrides ────────────────────────────────────────────

export function loadPaymentOverrides(): Promise<Map<string, PaymentMatchOverride>> {
  if (!mailStoreConfigured()) return Promise.resolve(new Map());
  return shared(
    () => payInflight,
    (p) => (payInflight = p),
    async () => {
      try {
        const recs = await getMailStore().listRecords({ kind: "payment_override", limit: 5000 });
        const byEntry = new Map<string, PaymentMatchOverride>();
        for (const r of recs) {
          const ov = r.data as Partial<PaymentMatchOverride>;
          if (ov.po || ov.notPayment) byEntry.set(r.id, ov as PaymentMatchOverride);
        }
        return byEntry;
      } catch (err) {
        console.warn("[overrides] payment overrides unavailable", err instanceof Error ? err.message : err);
        return new Map();
      }
    },
  );
}

/** Payment entries as the ledger should see them, with every person's correction applied. */
export async function withPaymentOverrides(entries: PaymentEntry[]): Promise<PaymentEntry[]> {
  const byEntry = await loadPaymentOverrides();
  if (!byEntry.size) return entries;
  return entries.map((e) => applyPaymentOverride(e, byEntry.get(e.id)));
}

/**
 * Put a payment on another PO, say it is not a deal payment, or undo:
 *   { entryId, po, by, note? } | { entryId, notPayment: true, by, note? } | { entryId, reset: true, by }
 */
export async function savePaymentOverride(body: Record<string, unknown>): Promise<PaymentMatchOverride | null> {
  if (!mailStoreConfigured()) throw new OverrideError("No database is connected.", 503);
  const entryId = clean(body.entryId, 400);
  if (!entryId) throw new OverrideError("Which payment?", 400);
  const by = clean(body.by, 80);
  if (!by) throw new OverrideError("Add your name so the team knows who moved it.", 400);
  const store = getMailStore();
  const [entry] = await store.listPayments({ ids: [entryId], limit: 1 });
  if (!entry) throw new OverrideError("Payment not found.", 404);
  const at = new Date().toISOString();
  const note = clean(body.note, 500) || null;
  let next: PaymentMatchOverride | null = null;
  if (body.reset !== true) {
    const notPayment = body.notPayment === true;
    const po = notPayment ? null : clean(body.po, 60).toUpperCase();
    if (!notPayment && !po) throw new OverrideError("Write the PO number it belongs to.", 400);
    next = { po, notPayment, by, at, note, wasPos: entry.allocations.map((a) => a.po || "").filter(Boolean) };
  }
  const data = next ?? { po: null, notPayment: false, by, at, note, wasPos: [], reset: true };
  await store.upsertRecords([{ kind: "payment_override", id: entryId, dealKey: entry.dealKey, owner: by, data: data as unknown as Record<string, unknown>, createdAt: at }]);
  return next;
}
