/**
 * The order journey (orderJourney.ts) for a PO master row (SNSPL_PO_MASTER.xlsx).
 * Client-safe: works on the rows /api/po-master returns.
 */
import { MILESTONE_INDEX, buildJourney, looksLikeFood, stepOfPoStatus, type Journey } from "./orderJourney";
import type { PoMasterRow } from "./poMasterTypes";

const DAY = 86_400_000;

const text = (v: PoMasterRow[string]) => (v == null ? "" : String(v).trim());

export function poJourney(header: PoMasterRow, lines: PoMasterRow[] = [], now = Date.now()): Journey {
  return buildJourney({
    current: stepOfPoStatus(text(header.status)),
    orderDate: text(header.po_date) || null,
    sailedOn: text(header.actual_ship_date) || null,
    food: looksLikeFood(text(header.principal), ...lines.map((l) => text(l.item_as_written))),
    hasPaper: {
      factory_po: Boolean(text(header.vendor_id)),
      factory_confirms: Boolean(text(header.factory_pi_no)),
    },
    now,
  });
}

/** What blocks the order, in plain words. */
export function poIssues(header: PoMasterRow, discrepancies: PoMasterRow[] = [], now = Date.now()): string[] {
  const out: string[] = [];
  if (text(header.fraud_risk) === "Y") out.push("Marked as a fraud risk: check the sender before acting");
  if (!text(header.vendor_id)) out.push("Factory not mapped");
  const step = stepOfPoStatus(text(header.status));
  if (step > MILESTONE_INDEX.factory_confirms && !text(header.factory_pi_no)) out.push("No factory confirmation (PI) on file");
  const open = discrepancies.filter((d) => text(d.resolved) !== "Y").length;
  if (open) out.push(`${open} PO / PI ${open === 1 ? "mismatch" : "mismatches"} open`);
  const promised = Date.parse(text(header.promised_ship_or_ready_date));
  const shipped = Boolean(text(header.actual_ship_date));
  const status = text(header.status);
  const beforeShip = ["Draft", "Confirmed", "Inspection", "Booked"].includes(status);
  if (Number.isFinite(promised) && !shipped && beforeShip && promised < now) {
    out.push(`Ready date passed ${Math.floor((now - promised) / DAY)} days ago`);
  }
  return out;
}

/** "nimisha@snspl.in" → "Nimisha": a name only, never the address. */
export function snsplOwnerName(raw: PoMasterRow[string]): string | null {
  const v = text(raw);
  if (!v) return null;
  const local = v.split("@")[0] || "";
  const name = local.replace(/[._-]+/g, " ").trim();
  if (!name) return null;
  return name.replace(/\b\w/g, (c) => c.toUpperCase());
}
