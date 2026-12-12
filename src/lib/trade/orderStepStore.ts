/**
 * Stages of an order confirmed by hand on /orders (mail_records kind "order_step",
 * id = `${processed_deals id}:${stage key}`). A cleared record is kept with `cleared: true`
 * so the history of who confirmed what stays. Server only.
 */
import { getMailStore, mailStoreConfigured } from "@/lib/mail/store";
import { BONES } from "./orderFishbone";
import type { StepRecord, StepRecords } from "./orderSteps";
import { OverrideError } from "./dealOverrideStore";

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

export async function loadStepRecords(): Promise<StepRecords> {
  if (!mailStoreConfigured()) return {};
  const recs = await getMailStore().listRecords({ kind: "order_step", limit: 5000 });
  const out: StepRecords = {};
  for (const r of recs) {
    const d = r.data as Partial<StepRecord> & { cleared?: boolean };
    if (d.cleared || !d.stage || !d.status || !r.dealKey) continue;
    (out[r.dealKey] ||= {})[d.stage] = d as StepRecord;
  }
  return out;
}

/**
 * { deal: rowId, stage, status: "done" | "not_needed", date?: YYYY-MM-DD, by, note? } or
 * { deal, stage, clear: true, by } to take a confirmation back.
 */
export async function saveStepRecord(rowId: string, body: Record<string, unknown>): Promise<StepRecord | null> {
  if (!mailStoreConfigured()) throw new OverrideError("No database is connected.", 503);
  const stage = clean(body.stage, 20);
  if (!BONES.some((b) => b.key === stage)) throw new OverrideError("Unknown stage.", 400);
  const by = clean(body.by, 80);
  if (!by) throw new OverrideError("Add your name so the team knows who confirmed it.", 400);
  const at = new Date().toISOString();
  let rec: StepRecord | null = null;
  if (body.clear !== true) {
    const status = body.status === "not_needed" ? "not_needed" : body.status === "done" ? "done" : null;
    if (!status) throw new OverrideError("Say whether the stage is done or not needed.", 400);
    const date = clean(body.date, 10) || at.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new OverrideError("That date does not look right.", 400);
    if (Date.parse(date) > Date.now() + 86_400_000) throw new OverrideError("The date is in the future.", 400);
    rec = { stage, status, date, by, note: clean(body.note, 500) || null, at };
  }
  const data = rec ?? { stage, by, at, cleared: true };
  await getMailStore().upsertRecords([
    { kind: "order_step", id: `${rowId}:${stage}`, dealKey: rowId, owner: by, data: data as unknown as Record<string, unknown>, createdAt: at },
  ]);
  return rec;
}
