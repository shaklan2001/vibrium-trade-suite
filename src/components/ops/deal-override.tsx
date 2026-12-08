"use client";

import { useState } from "react";
import { PencilLine, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { OVERRIDE_FIELDS, OVERRIDE_LABELS, readValue, type OverrideField } from "@/lib/trade/dealOverride";
import { rememberAuthor, storedAuthor } from "@/lib/trade/dealUpdateEvents";
import { hydrateMailboxBook } from "@/lib/trade/mailboxHydrate";
import { useTradeStore } from "@/lib/trade/store";
import { ALL_STAGES, STAGE_LABELS, type Deal } from "@/types/trade";

const NUMERIC = new Set<OverrideField>(["poValue", "piValue", "totalCbm"]);
const show = (field: OverrideField, v: string | number | null | undefined) =>
  v == null || v === "" ? "not read" : NUMERIC.has(field) && typeof v === "number" ? v.toLocaleString("en-US", { maximumFractionDigits: 3 }) : String(v);

/**
 * Correct what the agents read on this deal (PO / PI figures, the stage) by hand.
 * A value set here wins over the mails, stays when the deal is read again, and can be undone.
 */
export function DealOverride({ deal }: { deal: Deal }) {
  const ov = deal.overridden;
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [stage, setStage] = useState<string>("");
  const [by, setBy] = useState(storedAuthor() || "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  if (!deal.mailboxSourceId) return null;

  function start() {
    const v: Record<string, string> = {};
    for (const f of OVERRIDE_FIELDS) v[f] = String(readValue(deal, f) ?? "");
    setValues(v);
    setStage(deal.stage);
    setNote("");
    setOpen(true);
  }

  async function send(body: Record<string, unknown>, done: string) {
    if (!by.trim()) {
      toast.error("Add your name first.");
      return;
    }
    rememberAuthor(by);
    setBusy(true);
    try {
      const res = await fetch("/api/deal-overrides", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deal: deal.mailboxSourceId, by, note, ...body }),
      });
      const j = (await res.json()) as { error?: string };
      if (!res.ok) {
        toast.error(j.error || "Could not save");
        return;
      }
      setOpen(false);
      toast.success(done);
      await refreshDeal(deal);
      // The rest of the book (value, commission, ledgers on other pages) follows in the background.
      void hydrateMailboxBook({ force: true });
    } catch {
      toast.error("Could not reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function save() {
    const fields: Record<string, string> = {};
    for (const f of OVERRIDE_FIELDS) {
      const before = String(readValue(deal, f) ?? "");
      if ((values[f] ?? "").trim() !== before.trim()) fields[f] = values[f].trim();
    }
    const stageChanged = stage !== deal.stage;
    if (!Object.keys(fields).length && !stageChanged) {
      toast.message("Nothing changed.");
      return;
    }
    const summary = [
      ...Object.entries(fields).map(([f, v]) => `${OVERRIDE_LABELS[f as OverrideField]} ${show(f as OverrideField, readValue(deal, f as OverrideField))} → ${v}`),
      ...(stageChanged ? [`Stage ${STAGE_LABELS[deal.stage]} → ${STAGE_LABELS[stage as keyof typeof STAGE_LABELS]}`] : []),
    ].join("; ");
    void send({ fields, summary, ...(stageChanged ? { stage } : {}) }, "Saved. The deal now uses your figures.");
  }

  const changed = [...(ov?.fields ?? [])];

  return (
    <section className="mb-4 rounded-lg border border-zinc-200 bg-white p-4 text-sm text-zinc-800">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-2 font-semibold">
          <PencilLine className="h-4 w-4 text-zinc-500" aria-hidden />
          Corrections
        </h3>
        <span className="text-xs text-zinc-500">
          {ov ? `${changed.length + (ov.stage ? 1 : 0)} set by hand · ${ov.by} · ${ov.at.slice(0, 10)}` : "Figures read from the PO / PI and mails"}
        </span>
        {!open ? (
          <button type="button" className="du-text-btn ml-auto" onClick={start}>
            <PencilLine className="h-3 w-3" aria-hidden /> Correct…
          </button>
        ) : null}
      </div>

      {ov && !open ? (
        <ul className="mt-2 space-y-1 text-xs">
          {ov.stage ? (
            <OverrideRow label="Stage" now={STAGE_LABELS[deal.stage]} was={ov.wasStage ? STAGE_LABELS[ov.wasStage] : "not read"} busy={busy} onUndo={() => void send({ stage: null }, "Stage goes back to what the mails say.")} />
          ) : null}
          {changed.map((f) => (
            <OverrideRow
              key={f}
              label={OVERRIDE_LABELS[f]}
              now={show(f, readValue(deal, f))}
              was={show(f, ov.was[f])}
              busy={busy}
              onUndo={() => void send({ fields: { [f]: "" } }, `${OVERRIDE_LABELS[f]} goes back to what was read.`)}
            />
          ))}
          {ov.note ? <li className="text-zinc-500">Note: {ov.note}</li> : null}
        </ul>
      ) : null}

      {open ? (
        <div className="mt-3">
          <p className="mb-2 text-xs text-zinc-500">Change only what is wrong. Your value wins over what the agents read, and the value, commission and ledger follow it.</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {OVERRIDE_FIELDS.map((f) => (
              <label key={f} className="du-field">
                <span className="du-label">
                  {OVERRIDE_LABELS[f]}
                  {ov?.fields.includes(f) ? <span className="ml-1 text-amber-700">· set by hand</span> : null}
                </span>
                <input
                  className="du-input"
                  type={f === "readyDate" ? "date" : "text"}
                  inputMode={NUMERIC.has(f) ? "decimal" : undefined}
                  value={values[f] ?? ""}
                  onChange={(e) => setValues((v) => ({ ...v, [f]: e.target.value }))}
                  placeholder={f === "currency" ? "USD" : NUMERIC.has(f) ? "0" : ""}
                  maxLength={160}
                />
              </label>
            ))}
            <label className="du-field">
              <span className="du-label">Stage{ov?.stage ? <span className="ml-1 text-amber-700">· set by hand</span> : null}</span>
              <select className="du-input" value={stage} onChange={(e) => setStage(e.target.value)}>
                {ALL_STAGES.map((s) => (
                  <option key={s} value={s}>
                    {STAGE_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
            <label className="du-field">
              <span className="du-label">Your name</span>
              <input className="du-input" value={by} onChange={(e) => setBy(e.target.value)} placeholder="e.g. Radha" maxLength={80} />
            </label>
            <label className="du-field sm:col-span-3">
              <span className="du-label">Why (optional)</span>
              <input className="du-input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. revised PO 12 Nov" maxLength={500} />
            </label>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
            {ov ? (
              <button type="button" className="du-text-btn mr-auto" onClick={() => void send({ clear: true }, "All corrections removed.")} disabled={busy}>
                <RotateCcw className="h-3 w-3" aria-hidden /> Remove all corrections
              </button>
            ) : null}
            {!by.trim() ? <span className="du-missing">Add your name.</span> : null}
            <button type="button" className="du-text-btn" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </button>
            <button type="button" className="du-confirm" onClick={save} disabled={busy || !by.trim()}>
              {busy ? "Saving…" : "Save corrections"}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function OverrideRow({ label, now, was, busy, onUndo }: { label: string; now: string; was: string; busy: boolean; onUndo: () => void }) {
  return (
    <li className="flex flex-wrap items-center gap-2">
      <span className="font-medium text-zinc-700">{label}:</span>
      <span className="text-zinc-900">{now}</span>
      <span className="text-zinc-400">(read: {was})</span>
      <button type="button" className="du-text-btn ml-auto" onClick={onUndo} disabled={busy}>
        <RotateCcw className="h-3 w-3" aria-hidden /> Undo
      </button>
    </li>
  );
}

/** Read this one deal again (with its overrides) and put the corrected figures on it now. */
export async function refreshDeal(deal: { id: string; mailboxSourceId?: string | null }) {
  if (!deal.mailboxSourceId) return;
  try {
    const res = await fetch(`/api/processed-deals/evidence?id=${encodeURIComponent(deal.mailboxSourceId)}`, { cache: "no-store" });
    if (!res.ok) return;
    const { deal: fresh } = (await res.json()) as { deal?: Deal | null };
    if (!fresh) return;
    useTradeStore.getState().updateDeal(deal.id, {
      po: fresh.po,
      pi: fresh.pi,
      stage: fresh.stage,
      overridden: fresh.overridden,
      mailboxPoNumbers: fresh.mailboxPoNumbers,
    });
  } catch {
    // The background reload still brings it.
  }
}
