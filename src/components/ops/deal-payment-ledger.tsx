"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Landmark, Mail, MessageCircle, Plus } from "lucide-react";
import { Badge, Card, CardHeader } from "@/components/ui/primitives";
import { EXPENSE_HEAD_LABELS, type ExpenseTag } from "@/lib/mail/expenseHeads";
import type { PaymentEntry } from "@/lib/mail/payments";
import { BASIS_LABELS, buildPaymentLedger, ordersForDeal, type OrderLedger } from "@/lib/trade/paymentLedger";
import { useTradeStore } from "@/lib/trade/store";
import { onDealUpdatesChanged, openCopilot } from "@/lib/trade/dealUpdateEvents";
import type { Deal } from "@/types/trade";

const STATUS: Record<OrderLedger["status"], { label: string; tone: "neutral" | "success" | "warning" | "info" | "danger" }> = {
  no_value: { label: "No PO, PI or invoice value on record", tone: "neutral" },
  unpaid: { label: "Nothing paid yet", tone: "warning" },
  part_paid: { label: "Part paid", tone: "info" },
  paid: { label: "Paid in full", tone: "success" },
  overpaid: { label: "Paid more than PO value", tone: "danger" },
  currency_mismatch: { label: "Different currency from PO", tone: "warning" },
};

const KIND: Record<string, string> = {
  payment_received: "Received",
  payment_sent: "Payer says sent",
  payment_request: "Requested",
};

function money(n: number | null | undefined, ccy: string | null) {
  if (n == null) return "—";
  return `${ccy || ""} ${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`.trim();
}

/** Payment entries are shared by every deal page; fetched once per page load. */
let entriesPromise: Promise<PaymentEntry[]> | null = null;
function loadEntries() {
  entriesPromise ||= fetch("/api/payments/entries", { cache: "no-store" })
    .then((r) => (r.ok ? (r.json() as Promise<{ entries: PaymentEntry[] }>) : Promise.reject(new Error(String(r.status)))))
    .then((b) => b.entries || [])
    .catch((err) => {
      entriesPromise = null;
      throw err;
    });
  return entriesPromise;
}

type BankLine = {
  id: string;
  date: string;
  kind: string;
  amountInr: number;
  currency?: string;
  gross?: number | null;
  pos: string[];
  invoiceNo: string | null;
  status?: string;
  particulars?: string;
  party?: string | null;
  expense?: ExpenseTag | null;
};

/** Bank statement trade lines, fetched once per page load (empty when none were read). */
let bankPromise: Promise<BankLine[]> | null = null;
function loadBankLines() {
  bankPromise ||= fetch("/api/payments/bank-lines", { cache: "no-store" })
    .then((r) => (r.ok ? (r.json() as Promise<{ lines: BankLine[] }>) : { lines: [] }))
    .then((b) => b.lines || [])
    .catch(() => []);
  return bankPromise;
}

/** Paid vs PO value per order, reconciled from the payment emails (Payment Reader ledger). */
export function DealPaymentLedger({ deal }: { deal: Deal }) {
  const deals = useTradeStore((s) => s.deals);
  const [entries, setEntries] = useState<PaymentEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [bank, setBank] = useState<BankLine[]>([]);

  useEffect(() => {
    let alive = true;
    void loadBankLines().then((l) => alive && setBank(l));
    // A bank line matched to a deal (or undone): read the bank lines again.
    const off = onDealUpdatesChanged(() => {
      bankPromise = null;
      void loadBankLines().then((l) => alive && setBank(l));
    });
    return () => {
      alive = false;
      off();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const read = () =>
      loadEntries()
        .then((e) => alive && setEntries(e))
        .catch(() => alive && setFailed(true));
    void read();
    // A payment logged or undone through Copilot: read the ledger again.
    const off = onDealUpdatesChanged(() => {
      entriesPromise = null;
      void read();
    });
    return () => {
      alive = false;
      off();
    };
  }, []);

  // Matched against every deal in the book, so a payment for several POs lands on each of them.
  const orders: OrderLedger[] | null = useMemo(
    () => (entries ? ordersForDeal(buildPaymentLedger(entries, deals), deal) : null),
    [entries, deals, deal],
  );

  // Bank lines tagged as an expense and charged to this deal (travel, samples, courier…).
  const costs = useMemo(() => bank.filter((b) => b.status === "expense" && b.expense?.dealId === deal.id).sort((a, b) => b.date.localeCompare(a.date)), [bank, deal.id]);

  if ((failed || (orders && !orders.length)) && !costs.length) return null;

  return (
    <Card className="mb-4">
      <CardHeader
        title="Payment ledger"
        description="Read from payment advices, TT copies and requests in the mailboxes, plus payments the team logged from WhatsApp or calls"
        action={
          <button type="button" className="du-text-btn" onClick={() => openCopilot({ prefill: "" })}>
            <Plus className="h-3 w-3" aria-hidden /> Log a payment
          </button>
        }
      />
      {failed || (orders && !orders.length) ? null : !orders ? (
        <p className="px-4 pb-4 text-sm text-zinc-500">Reading the payment ledger…</p>
      ) : (
        <div className="divide-y divide-zinc-100">
          {orders.map((o) => {
            const st = STATUS[o.status];
            return (
              <div key={o.po} className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-zinc-600">
                    {o.basis === "pi" ? "PI" : o.basis === "commercial_invoice" ? "Invoice" : "PO"} {o.basisDoc?.number || o.po}
                  </span>
                  <Badge tone={st.tone}>{st.label}</Badge>
                  {o.sharedUnsplit ? <span className="text-xs text-zinc-500">{o.sharedUnsplit} shared payment(s) not split per PO</span> : null}
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                  <div>
                    <dt className="text-xs text-zinc-500" title={o.basisDoc?.fileName || undefined}>
                      {o.basis ? BASIS_LABELS[o.basis] : "PO value"}
                      {o.basisDoc?.side === "factory" && o.basis !== "po" ? " (factory)" : ""}
                    </dt>
                    <dd className="font-medium text-zinc-900">{money(o.basisValue, o.currency)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-zinc-500">Received</dt>
                    <dd className="font-medium text-zinc-900">{money(o.buyer.received, o.currency)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-zinc-500">Sent, not confirmed</dt>
                    <dd className="font-medium text-zinc-900">{money(o.buyer.sentUnconfirmed, o.currency)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-zinc-500">Outstanding</dt>
                    <dd className="font-medium text-zinc-900">{o.outstanding == null ? "—" : money(Math.max(0, o.outstanding), o.currency)}</dd>
                  </div>
                </dl>
                {o.openedFromDocument && !o.lines.length ? (
                  <p className="mt-2 text-xs text-zinc-500">No payment recorded yet.</p>
                ) : null}
                <ul className="mt-2 space-y-1">
                  {bank
                    .filter((b) => b.status !== "ignored" && b.status !== "expense" && b.status !== "to_tag")
                    .filter((b) => b.pos.some((p) => p.toUpperCase().replace(/[^A-Z0-9]/g, "") === o.po.toUpperCase().replace(/[^A-Z0-9]/g, "")))
                    .map((b) => (
                      <li key={`bank-${b.id}`} className="flex flex-wrap items-center gap-x-2 text-xs text-emerald-800">
                        <span className="w-20 shrink-0 tabular-nums">{b.date}</span>
                        <Landmark className="h-3 w-3 shrink-0" aria-hidden />
                        <span className="font-medium">
                          Confirmed in bank {b.currency || "INR"} {Math.abs(b.amountInr).toLocaleString(b.currency && b.currency !== "INR" ? "en-US" : "en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                        {b.gross && b.gross !== Math.abs(b.amountInr) ? <span>· sent {money(b.gross, b.currency || null)} before bank charges</span> : null}
                        {b.invoiceNo ? <span>· commission invoice {b.invoiceNo}</span> : null}
                      </li>
                    ))}
                  {o.lines.map((l) => (
                    <li key={`${l.entryId}-${o.po}`} className="flex flex-wrap items-center gap-x-2 text-xs text-zinc-600">
                      <span className="w-20 shrink-0 tabular-nums text-zinc-500">{l.date}</span>
                      <span className="font-medium text-zinc-800">
                        {KIND[l.kind] || l.kind} {money(l.amount ?? l.total, l.currency)}
                      </span>
                      {l.side && l.side !== "buyer" ? <span>({l.side})</span> : null}
                      {l.alsoCovers.length ? (
                        <span>
                          · also covers {l.alsoCovers.slice(0, 3).join(", ")}
                          {l.split === "pro_rata" ? " (split pro rata)" : l.split === "shared" ? " (not split)" : ""}
                        </span>
                      ) : null}
                      {l.reference ? <span>· ref {l.reference}</span> : null}
                      {l.bankAdvice ? (
                        <span className="du-offmail-tag du-bank-tag" title={l.summary || undefined}>
                          <Landmark className="h-3 w-3" aria-hidden /> from bank advice
                        </span>
                      ) : l.offMail ? (
                        <span className="du-offmail-tag" title={l.summary || undefined}>
                          <MessageCircle className="h-3 w-3" aria-hidden /> logged off-mail
                        </span>
                      ) : null}
                      {l.mailHref ? (
                        <Link href={l.mailHref} className="inline-flex items-center gap-1 text-teal-700 hover:underline">
                          <Mail className="h-3 w-3" aria-hidden /> email
                        </Link>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}
      {costs.length ? (
        <div className="border-t border-zinc-100 px-4 py-3">
          <p className="text-xs font-medium text-zinc-700">Costs charged to this deal (from bank lines)</p>
          <ul className="mt-1.5 space-y-1">
            {costs.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-x-2 text-xs text-zinc-600">
                <span className="w-20 shrink-0 tabular-nums text-zinc-500">{c.date}</span>
                <span className="font-medium text-zinc-800">
                  {c.expense ? EXPENSE_HEAD_LABELS[c.expense.head] : "Expense"} {money(Math.abs(c.amountInr), c.currency || "INR")}
                </span>
                {c.party || c.particulars ? <span>· {(c.party || c.particulars || "").slice(0, 60)}</span> : null}
                {c.expense?.note ? <span>· {c.expense.note}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}
