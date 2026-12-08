/**
 * Material changes told to Copilot (server-only): message → proposal (deal resolved from the book,
 * current values shown next to the new ones; nothing saved). The confirm card saves through
 * POST /api/deal-overrides, the same path as the deal page's Corrections card.
 */
import { randomUUID } from "node:crypto";
import { CHANGE_LABELS, detectDealChange } from "@/lib/trade/dealChange";
import { readValue, type OverrideField } from "@/lib/trade/dealOverride";
import type { DealUpdateDealRef } from "@/lib/trade/dealUpdate";
import type { CommercialModelFilter } from "@/lib/trade/commercialModel";
import { STAGE_LABELS, type Deal, type DealStage } from "@/types/trade";
import { getCopilotBook } from "./book";
import { dealHref } from "./context";
import { resolveDeals } from "./dealUpdates";
import { dealPos } from "./retrieve";

/** `to` is what the card shows; `value` is what is saved (the stage id for the stage line). */
export type DealChangeLine = { field: OverrideField | "stage"; label: string; to: string; value: string | number };

/** A deal the change can go on, with what each changed field holds now. */
export type DealChangeDeal = DealUpdateDealRef & { current: Record<string, string | null> };

export type DealChangeProposal = {
  kind: "deal_change";
  id: string;
  changes: DealChangeLine[];
  /** The message, kept as the reason on the record. */
  note: string;
  deal: DealChangeDeal | null;
  candidates: DealChangeDeal[];
  dealHint: string | null;
};

const show = (v: string | number | null): string | null => (v == null || v === "" ? null : typeof v === "number" ? v.toLocaleString("en-US", { maximumFractionDigits: 3 }) : String(v));

function refOf(d: Deal, lines: DealChangeLine[]): DealChangeDeal {
  const current: Record<string, string | null> = {};
  for (const l of lines) current[l.field] = l.field === "stage" ? STAGE_LABELS[d.stage as DealStage] : show(readValue(d, l.field));
  return {
    id: d.id,
    key: d.mailboxSourceId || d.id,
    code: d.code,
    title: d.title.slice(0, 90),
    href: dealHref(d),
    pos: dealPos(d).slice(0, 8),
    currency: d.po?.currency || d.pi?.currency || null,
    current,
  };
}

export async function proposeDealChange(
  message: string,
  ctx: { focusDealId?: string; activeDealIds?: string[]; bookFilter?: CommercialModelFilter },
): Promise<DealChangeProposal | null> {
  const parsed = detectDealChange(message);
  if (!parsed) return null;
  const book = await getCopilotBook();
  const lines: DealChangeLine[] = [
    ...parsed.changes.map((c) => ({ field: c.field, label: CHANGE_LABELS[c.field], to: show(c.value) ?? "", value: c.value })),
    ...(parsed.stage ? [{ field: "stage" as const, label: CHANGE_LABELS.stage, to: STAGE_LABELS[parsed.stage], value: parsed.stage }] : []),
  ];
  const { deals, hint } = resolveDeals(book, parsed.dealText, ctx);
  const candidates = deals.map((d) => refOf(d, lines));
  const deal = candidates.length === 1 ? candidates[0]! : null;
  return { kind: "deal_change", id: randomUUID(), changes: lines, note: parsed.note, deal, candidates, dealHint: deal ? null : hint };
}
