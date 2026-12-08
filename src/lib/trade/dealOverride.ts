/**
 * Overrides set by hand on the deal page: figures read from the PO / PI and the deal stage.
 * A person's value wins over what the agents read, and stays when the deal is read again.
 *
 * Stored per deal (mail_records kind "deal_override", id = processed_deals id), attached to the row
 * when the book is loaded (dealOverrideStore.ts) and applied in mapProcessedDeal right after the
 * PO / PI are read, so the value, commission, payment schedule and ledger all follow it.
 * Client-safe and pure.
 */
import { ALL_STAGES, type CommercialDocument, type Deal, type DealStage } from "@/types/trade";

export const OVERRIDE_FIELDS = [
  "poNumber",
  "poValue",
  "currency",
  "buyer",
  "factory",
  "piValue",
  "incoterm",
  "paymentTerms",
  "readyDate",
  "totalCbm",
] as const;

export type OverrideField = (typeof OVERRIDE_FIELDS)[number];

export const OVERRIDE_LABELS: Record<OverrideField, string> = {
  poNumber: "PO number",
  poValue: "PO value (buyer)",
  currency: "Currency",
  buyer: "Buyer",
  factory: "Factory",
  piValue: "PI value (factory)",
  incoterm: "Incoterm",
  paymentTerms: "Payment terms",
  readyDate: "Ready date",
  totalCbm: "Total CBM",
};

const NUMERIC = new Set<OverrideField>(["poValue", "piValue", "totalCbm"]);

export type DealOverride = {
  fields: Partial<Record<OverrideField, string | number>>;
  stage: DealStage | null;
  by: string;
  at: string;
  /** Why it was changed (optional). */
  note: string | null;
  /** Earlier versions, oldest first: what was set, by whom, when. */
  history: { fields: DealOverride["fields"]; stage: DealStage | null; by: string; at: string; note: string | null }[];
};

export function isStage(v: unknown): v is DealStage {
  return typeof v === "string" && (ALL_STAGES as readonly string[]).includes(v);
}

/** A field value as typed, cleaned; null clears the override for that field. */
export function cleanOverrideValue(field: OverrideField, v: unknown): string | number | null {
  if (v == null || v === "") return null;
  if (NUMERIC.has(field)) {
    const n = typeof v === "number" ? v : Number(String(v).replace(/[^\d.-]/g, ""));
    return Number.isFinite(n) && n >= 0 && n < 1e10 ? Math.round(n * 1000) / 1000 : null;
  }
  const s = String(v).replace(/\s+/g, " ").trim();
  if (!s) return null;
  if (field === "currency") return /^[A-Za-z]{3}$/.test(s) ? s.toUpperCase() : null;
  if (field === "readyDate") return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : null;
  return s.slice(0, 160);
}

/** The value the agents read (shown next to the override, and as the form's starting value). */
export function readValue(deal: Pick<Deal, "po" | "pi">, field: OverrideField): string | number | null {
  const po = deal.po;
  const pi = deal.pi;
  switch (field) {
    case "poNumber":
      return po?.docNumber ?? null;
    case "poValue":
      return po?.totalAmount ?? null;
    case "currency":
      return po?.currency ?? pi?.currency ?? null;
    case "buyer":
      return po?.buyer ?? po?.consignee ?? null;
    case "factory":
      return pi?.factory ?? pi?.shipper ?? po?.factory ?? null;
    case "piValue":
      return pi?.totalAmount ?? null;
    case "incoterm":
      return po?.incoterm ?? pi?.incoterm ?? null;
    case "paymentTerms":
      return po?.paymentTerms ?? pi?.paymentTerms ?? null;
    case "readyDate":
      return po?.readyDate ?? pi?.readyDate ?? null;
    case "totalCbm":
      return po?.totalCbm ?? pi?.totalCbm ?? null;
  }
}

/**
 * Put the overridden figures on the deal's PO (buyer side) and PI (factory side), creating either when
 * the agents read none. Returns the buyer / factory totals to use for the deal's value.
 */
export function applyFigureOverrides(deal: Deal, ov: DealOverride | null | undefined): { buyerTotal?: number; factoryTotal?: number } {
  const f = ov?.fields;
  if (!f || !Object.keys(f).length) return {};
  const was: NonNullable<Deal["overridden"]>["was"] = {};
  for (const k of Object.keys(f) as OverrideField[]) was[k] = readValue(deal, k);
  const blank = (docType: "po" | "pi", side: "buyer" | "factory"): CommercialDocument => ({ docType, side, lines: [] });
  const touchesPo = ["poNumber", "poValue", "currency", "buyer", "incoterm", "paymentTerms", "readyDate", "totalCbm"].some((k) => f[k as OverrideField] != null);
  const touchesPi = f.factory != null || f.piValue != null;
  const po: CommercialDocument | undefined = touchesPo ? { ...(deal.po || blank("po", "buyer")) } : deal.po;
  const pi: CommercialDocument | undefined = touchesPi ? { ...(deal.pi || blank("pi", "factory")) } : deal.pi;
  if (po) {
    if (f.poNumber != null) po.docNumber = String(f.poNumber);
    if (f.poValue != null) po.totalAmount = Number(f.poValue);
    if (f.currency != null) po.currency = String(f.currency);
    if (f.buyer != null) po.buyer = String(f.buyer);
    if (f.incoterm != null) po.incoterm = String(f.incoterm);
    if (f.paymentTerms != null) po.paymentTerms = String(f.paymentTerms);
    if (f.readyDate != null) po.readyDate = String(f.readyDate);
    if (f.totalCbm != null) po.totalCbm = Number(f.totalCbm);
  }
  if (pi) {
    if (f.factory != null) pi.factory = String(f.factory);
    if (f.piValue != null) pi.totalAmount = Number(f.piValue);
    if (f.currency != null && !pi.currency) pi.currency = String(f.currency);
  }
  deal.po = po;
  deal.pi = pi;
  if (f.poNumber != null) {
    const n = String(f.poNumber);
    deal.mailboxPoNumbers = [...new Set([n, ...(deal.mailboxPoNumbers || [])])];
  }
  deal.overridden = { fields: Object.keys(f) as OverrideField[], stage: false, by: ov!.by, at: ov!.at, note: ov!.note, was };
  return { buyerTotal: f.poValue != null ? Number(f.poValue) : undefined, factoryTotal: f.piValue != null ? Number(f.piValue) : undefined };
}

/** The overridden stage, if any (applied after the agents' stage is worked out). */
export function applyStageOverride(deal: Deal, ov: DealOverride | null | undefined) {
  if (!ov?.stage || !isStage(ov.stage)) return;
  const wasStage = deal.stage;
  deal.stage = ov.stage;
  deal.overridden = { fields: deal.overridden?.fields ?? [], was: deal.overridden?.was ?? {}, stage: true, wasStage, by: ov.by, at: ov.at, note: ov.note };
}
