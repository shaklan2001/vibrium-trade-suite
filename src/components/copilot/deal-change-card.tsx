"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, PencilLine, RotateCcw, X } from "lucide-react";
import { refreshDeal } from "@/components/ops/deal-override";
import { rememberAuthor, storedAuthor } from "@/lib/trade/dealUpdateEvents";
import { hydrateMailboxBook } from "@/lib/trade/mailboxHydrate";
import type { DealChangeDeal, DealChangeProposal } from "@/lib/trade/copilot/dealChange";

export type DealChangeCardState = { status: "draft" | "saved" | "cancelled" | "undone"; dealKey?: string; error?: string };

/** Fields of a save/undo body for these lines. `undo` puts every field back to what the mails say. */
function bodyFor(p: DealChangeProposal, dealKey: string, by: string, undo: boolean) {
  const fields: Record<string, string | number> = {};
  let stage: string | null | undefined;
  for (const c of p.changes) {
    if (c.field === "stage") stage = undo ? null : String(c.value);
    else fields[c.field] = undo ? "" : c.value;
  }
  const summary = undo
    ? `Undid: ${p.changes.map((c) => c.label).join(", ")} back to what the mails say`
    : p.changes.map((c) => `${c.label} ${p.deal?.current[c.field] ?? "not read"} → ${c.to}`).join("; ");
  return { deal: dealKey, by, note: p.note, summary, fields, ...(stage !== undefined ? { stage } : {}) };
}

/** Confirm card for a material change told to Copilot ("change the PO value of PO 9086 to $12,000"). */
export function DealChangeCard({ proposal, state, onState }: { proposal: DealChangeProposal; state: DealChangeCardState; onState: (s: DealChangeCardState) => void }) {
  const [busy, setBusy] = useState(false);
  const [by, setBy] = useState(storedAuthor() || "");
  const [picked, setPicked] = useState<DealChangeDeal | null>(proposal.deal);
  const deal = picked;

  async function run(undo: boolean) {
    if (!deal) return;
    if (!by.trim()) {
      onState({ ...state, error: "Add your name so the team knows who changed it." });
      return;
    }
    rememberAuthor(by);
    setBusy(true);
    try {
      const res = await fetch("/api/deal-overrides", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyFor({ ...proposal, deal }, deal.key, by.trim(), undo)),
      });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onState({ ...state, error: j.error || "Could not save" });
        return;
      }
      onState({ status: undo ? "undone" : "saved", dealKey: deal.key });
      // The deal on screen follows at once; the rest of the book catches up in the background.
      await refreshDeal({ id: deal.id, mailboxSourceId: /^[a-z_]+:\S/i.test(deal.key) ? deal.key : null });
      void hydrateMailboxBook({ force: true });
    } catch {
      onState({ ...state, error: "Could not reach the server. Try again." });
    } finally {
      setBusy(false);
    }
  }

  if (state.status === "cancelled") return <p className="du-card du-card-muted text-xs text-zinc-500">Cancelled — nothing changed.</p>;
  const done = state.status === "saved";

  return (
    <div className={done ? "du-card du-card-done" : "du-card"}>
      <div className="du-head">
        <span className={done ? "du-done-icon" : "du-head-icon"} aria-hidden>
          {done ? <Check className="h-4 w-4" /> : <PencilLine className="h-4 w-4" />}
        </span>
        <div className="min-w-0">
          <p className="du-eyebrow">{done ? "Saved" : state.status === "undone" ? "Undone" : "Check before saving"}</p>
          <p className="du-title">{deal ? `Change ${deal.code}` : "Which deal?"}</p>
        </div>
      </div>

      {deal ? (
        <div className="du-deal">
          <div>
            <Link href={deal.href} className="du-deal-code">
              {deal.code}
            </Link>
            <p className="du-deal-title">{deal.title}</p>
          </div>
          {state.status === "draft" && proposal.candidates.length > 1 ? (
            <button type="button" className="du-text-btn" onClick={() => setPicked(null)}>
              Change deal
            </button>
          ) : null}
        </div>
      ) : (
        <div className="du-field">
          {proposal.dealHint ? <p className="du-hint">{proposal.dealHint}</p> : null}
          <ul className="du-picker-list du-picker-list-inline">
            {proposal.candidates.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => setPicked(c)}>
                  <span className="du-deal-code">{c.code}</span> <span className="du-deal-title">{c.title}</span>
                </button>
              </li>
            ))}
            {!proposal.candidates.length ? <li className="du-picker-empty">No deal found. Say the PO number, e.g. “… for PO 9086”.</li> : null}
          </ul>
        </div>
      )}

      {deal ? (
        <ul className="mt-2 space-y-1 text-sm">
          {proposal.changes.map((c) => (
            <li key={c.field} className="flex flex-wrap items-center gap-x-2">
              <span className="font-medium text-zinc-700">{c.label}:</span>
              <span className="text-zinc-500">{deal.current[c.field] ?? "not read"}</span>
              <ArrowRight className="h-3 w-3 text-zinc-400" aria-hidden />
              <span className="font-semibold text-zinc-900">{c.to}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {deal && state.status === "draft" ? (
        <label className="du-field mt-2">
          <span className="du-label">Your name</span>
          <input className="du-input" value={by} onChange={(e) => setBy(e.target.value)} placeholder="e.g. Radha" maxLength={80} />
        </label>
      ) : null}

      <p className="du-done-text">
        {done
          ? "The deal, its value, commission and payment ledger use it now. Undo puts it back to what the mails say."
          : state.status === "undone"
            ? "Back to what the mails say."
            : "Your value wins over what the agents read, and stays when the deal is read again. It is recorded with your name."}
      </p>
      {state.error ? <p className="du-error">{state.error}</p> : null}
      <div className="du-actions">
        {state.status === "draft" ? (
          <>
            <button type="button" className="du-confirm" disabled={busy || !deal} onClick={() => void run(false)}>
              {busy ? "Saving…" : "Confirm & save"}
            </button>
            <button type="button" className="du-text-btn" disabled={busy} onClick={() => onState({ status: "cancelled" })}>
              <X className="h-3 w-3" aria-hidden /> Cancel
            </button>
          </>
        ) : done ? (
          <button type="button" className="du-text-btn" disabled={busy} onClick={() => void run(true)}>
            <RotateCcw className="h-3 w-3" aria-hidden /> {busy ? "Undoing…" : "Undo"}
          </button>
        ) : null}
      </div>
    </div>
  );
}
