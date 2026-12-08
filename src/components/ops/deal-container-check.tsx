"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Container, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import type { CheckReviewStatus, DealCheck } from "@/lib/trade/containerChecks";
import { RULE_LABELS } from "@/lib/trade/containerCheck";
import { rememberAuthor, storedAuthor } from "@/lib/trade/dealUpdateEvents";
import { cn } from "@/lib/utils";
import type { Deal } from "@/types/trade";

const STATUS: Record<CheckReviewStatus, { label: string; cls: string }> = {
  open: { label: "To check", cls: "bg-amber-50 text-amber-800" },
  escalated: { label: "Escalated", cls: "bg-red-50 text-red-700" },
  ok: { label: "Checked: correct", cls: "bg-emerald-50 text-emerald-700" },
  corrected: { label: "Corrected", cls: "bg-emerald-50 text-emerald-700" },
};

type Action = "ok" | "correct" | "escalate";

/**
 * Container & CBM mistakes found in the deal's mails, files and PO / PI, caught before booking.
 * A person checks each one: confirms it is right, records the correction, or escalates it.
 */
export function DealContainerCheck({ deal, onOpenCount }: { deal: Deal; onOpenCount?: (n: number) => void }) {
  const [checks, setChecks] = useState<DealCheck[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [showDone, setShowDone] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/checks/containers?deal=${encodeURIComponent(deal.id)}`, { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      setChecks(((await r.json()) as { checks: DealCheck[] }).checks || []);
    } catch {
      setFailed(true);
    }
  }, [deal.id]);

  useEffect(() => {
    void load();
  }, [load]);

  // The deal page shows how many are still to check on its Checks tab.
  const openCount = checks ? checks.filter((c) => c.status === "open" || c.status === "escalated").length : 0;
  useEffect(() => {
    onOpenCount?.(openCount);
  }, [openCount, onOpenCount]);

  if (failed || !checks || !checks.length) return null;
  const open = checks.filter((c) => c.status === "open" || c.status === "escalated");
  const done = checks.filter((c) => c.status === "ok" || c.status === "corrected");
  const errors = open.filter((c) => c.severity === "error").length;

  return (
    <section className="mb-4 rounded-lg border border-zinc-200 bg-white p-4 text-sm text-zinc-800">
      <h3 className="flex flex-wrap items-center gap-2 font-semibold">
        {open.length ? <AlertTriangle className={cn("h-4 w-4", errors ? "text-red-600" : "text-amber-600")} aria-hidden /> : <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden />}
        Container &amp; CBM check
        <span className="text-xs font-normal text-zinc-500">
          {open.length ? `${open.length} to check${errors ? ` · ${errors} likely wrong` : ""}` : "All findings checked"}
          {done.length ? ` · ${done.length} checked` : ""}
        </span>
      </h3>
      <p className="mt-1 text-xs text-zinc-500">Read from this deal&apos;s mails, files and PO / PI of the last year. Check each one before the booking is made.</p>
      <ul className="mt-3 space-y-3">
        {open.map((c) => (
          <CheckRow key={c.id} deal={deal} check={c} onChanged={load} />
        ))}
      </ul>
      {done.length ? (
        <div className="mt-3">
          <button type="button" className="du-text-btn" onClick={() => setShowDone((v) => !v)} aria-expanded={showDone}>
            {showDone ? "Hide" : "Show"} {done.length} checked
          </button>
          {showDone ? (
            <ul className="mt-2 space-y-3">
              {done.map((c) => (
                <CheckRow key={c.id} deal={deal} check={c} onChanged={load} />
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function CheckRow({ deal, check, onChanged }: { deal: Deal; check: DealCheck; onChanged: () => void }) {
  const [action, setAction] = useState<Action | null>(null);
  const [by, setBy] = useState(storedAuthor() || "");
  const [field, setField] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const st = STATUS[check.status];
  const r = check.review;

  async function send(body: Record<string, unknown>): Promise<boolean> {
    setBusy(true);
    try {
      const res = await fetch("/api/checks/containers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deal: deal.id, flagId: check.id, ...body }),
      });
      const j = (await res.json()) as { error?: string };
      if (!res.ok) {
        toast.error(j.error || "Could not save");
        return false;
      }
      setAction(null);
      onChanged();
      return true;
    } catch {
      toast.error("Could not reach the server. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function save() {
    if (!action) return;
    rememberAuthor(by);
    void send({
      action,
      by,
      note,
      ...(action === "escalate" ? { to: field } : action === "correct" ? { corrected: field } : {}),
    }).then((ok) => ok && toast.success(action === "escalate" ? `Escalated to ${field}` : action === "correct" ? "Correction recorded" : "Marked as checked"));
  }

  const missing = !by.trim() ? "Add your name." : action === "escalate" && !field.trim() ? "Who should decide?" : action === "correct" && !field.trim() ? "Write the correct figure." : null;

  return (
    <li className="rounded-md border border-zinc-100 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-medium", check.severity === "error" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800")}>
          {check.severity === "error" ? "Likely wrong" : "Check"}
        </span>
        <span className="text-xs font-medium text-zinc-700">{RULE_LABELS[check.rule]}</span>
        <span className={cn("ml-auto rounded px-1.5 py-0.5 text-[11px] font-medium", st.cls)}>{st.label}</span>
      </div>
      <p className="mt-1.5 text-[13px] text-zinc-900">{check.message}</p>
      {check.suggestion ? <p className="mt-0.5 text-xs text-zinc-600">Suggestion: {check.suggestion}</p> : null}
      <p className="mt-1 text-xs text-zinc-500">
        {check.source.href ? (
          <Link href={check.source.href} className="text-teal-700 hover:underline">
            {check.source.label}
          </Link>
        ) : (
          check.source.label
        )}
        {check.source.date ? ` · ${check.source.date.slice(0, 10)}` : ""}
      </p>
      {r ? (
        <p className="mt-1 text-xs text-zinc-600">
          {r.status === "escalated" ? `Escalated to ${r.to} by ${r.by}` : r.status === "corrected" ? `Corrected to “${r.corrected}” by ${r.by}` : `Checked by ${r.by}`}
          {` · ${r.at.slice(0, 10)}`}
          {r.note ? ` · ${r.note}` : ""}
          {r.history.length ? ` · earlier: ${r.history.map((h) => (h.status === "escalated" ? `escalated to ${h.to}` : h.status)).join(", ")}` : ""}
        </p>
      ) : null}

      {action ? (
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          {action !== "ok" ? (
            <label className="du-field">
              <span className="du-label">{action === "escalate" ? "Escalate to" : "Correct figure"}</span>
              <input
                className="du-input"
                value={field}
                onChange={(e) => setField(e.target.value)}
                placeholder={action === "escalate" ? "e.g. Kalpana" : check.suggestion ? check.suggestion.replace(/^.*?e\.g\.\s*/i, "").replace(/\.$/, "") : "e.g. 2 x 40' HC, 65.2 CBM"}
                maxLength={action === "escalate" ? 120 : 200}
              />
            </label>
          ) : null}
          <label className="du-field">
            <span className="du-label">Your name</span>
            <input className="du-input" value={by} onChange={(e) => setBy(e.target.value)} placeholder="e.g. Radha" maxLength={80} />
          </label>
          <label className="du-field">
            <span className="du-label">Note (optional)</span>
            <input className="du-input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={action === "ok" ? "e.g. booked as 40' HC" : "e.g. factory to revise PL"} maxLength={500} />
          </label>
          <div className="flex items-center justify-end gap-2 sm:col-span-3">
            {missing ? <span className="du-missing">{missing}</span> : null}
            <button type="button" className="du-text-btn" onClick={() => setAction(null)} disabled={busy}>
              Cancel
            </button>
            <button type="button" className="du-confirm" onClick={save} disabled={Boolean(missing) || busy}>
              {busy ? "Saving…" : action === "escalate" ? "Escalate" : action === "correct" ? "Save correction" : "Confirm it's right"}
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {check.status === "open" || check.status === "escalated" ? (
            <>
              <button type="button" className="du-text-btn" onClick={() => setAction("ok")}>
                <CheckCircle2 className="h-3 w-3" aria-hidden /> It&apos;s right
              </button>
              <button type="button" className="du-text-btn" onClick={() => setAction("correct")}>
                <Container className="h-3 w-3" aria-hidden /> Corrected…
              </button>
              {check.status === "open" ? (
                <button type="button" className="du-text-btn" onClick={() => setAction("escalate")}>
                  <AlertTriangle className="h-3 w-3" aria-hidden /> Escalate…
                </button>
              ) : null}
            </>
          ) : (
            <button type="button" className="du-text-btn" onClick={() => void send({ action: "reopen" })} disabled={busy}>
              <RotateCcw className="h-3 w-3" aria-hidden /> Reopen
            </button>
          )}
        </div>
      )}
    </li>
  );
}
