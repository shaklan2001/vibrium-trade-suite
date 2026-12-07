"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, Search } from "lucide-react";
import { WindowedWarnings } from "@/components/ops/warning-windows";
import { dealCommercialModel, type CommercialModel } from "@/lib/trade/commercialModel";
import {
  formatMoneyWithRate,
  getDisplayCurrency,
  USD_TO_INR,
} from "@/lib/trade/currencyDisplay";
import {
  dealLastActivity,
  dealLink,
  dealValueUsd,
  type EntityMetrics,
  type MoneySide,
} from "@/lib/trade/entity360";
import { hydrateMailboxBook } from "@/lib/trade/mailboxHydrate";
import { useTradeStore } from "@/lib/trade/store";
import { STAGE_LABELS, type Deal, type PaymentScheduleSide } from "@/types/trade";

/* ── Formatting ───────────────────────────────────────────────────────── */

function trim(x: number) {
  const s = Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(1);
  return s.endsWith(".0") ? s.slice(0, -2) : s;
}

/** Compact money in the display currency: $9.3M / $412k, ₹7.7 Cr / ₹4.1 L. */
export function money(n: number) {
  if (!n) return "—";
  if (getDisplayCurrency() === "INR") {
    const inr = n * USD_TO_INR;
    if (Math.abs(inr) >= 1e7) return `₹${trim(inr / 1e7)} Cr`;
    if (Math.abs(inr) >= 1e5) return `₹${trim(inr / 1e5)} L`;
    if (Math.abs(inr) >= 1000) return `₹${trim(inr / 1000)}k`;
    return formatMoneyWithRate(n, "INR", USD_TO_INR);
  }
  if (Math.abs(n) >= 1e6) return `$${trim(n / 1e6)}M`;
  if (Math.abs(n) >= 1000) return `$${trim(n / 1000)}k`;
  return `$${Math.round(n).toLocaleString()}`;
}

export function shortDay(iso: string | null | undefined) {
  if (!iso) return "—";
  const t = Date.parse(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(t)) return "—";
  return new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" });
}

export function ago(iso: string | null | undefined) {
  if (!iso) return "no mail";
  const days = Math.floor((Date.now() - Date.parse(`${iso.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 45) return `${days} days ago`;
  if (days < 365) return `${Math.round(days / 30)} months ago`;
  return "over a year ago";
}

export const BOOK_LABEL: Record<CommercialModel, { short: string; long: string }> = {
  agency_commission: { short: "Agency", long: "Agency · SNSPL" },
  trader_principal: { short: "Trader", long: "Trader · Global Praise" },
};

/* ── Book loading ─────────────────────────────────────────────────────── */

/** Loads the mailbox book once (like the Command Center does) and returns its state. */
export function useBook() {
  const deals = useTradeStore((s) => s.deals);
  const status = useTradeStore((s) => s.mailboxBookStatus);
  const error = useTradeStore((s) => s.mailboxBookError);
  const filter = useTradeStore((s) => s.commercialModelFilter);
  useTradeStore((s) => s.displayCurrency);
  useEffect(() => {
    if (status === "idle") void hydrateMailboxBook();
  }, [status]);
  return { deals, status, error, filter, loading: status === "idle" || status === "loading" };
}

/* ── Pieces ───────────────────────────────────────────────────────────── */

export function BookChip({ model }: { model: CommercialModel }) {
  return <span className={`e3-book e3-book-${model === "agency_commission" ? "agency" : "trader"}`}>{BOOK_LABEL[model].short}</span>;
}

export function Kpi({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "danger" | "warning" | "good" }) {
  return (
    <div className={`e3-kpi ${tone ? `e3-kpi-${tone}` : ""}`}>
      <span className="e3-kpi-label">{label}</span>
      <strong className="e3-kpi-value">{value}</strong>
      {sub ? <span className="e3-kpi-sub">{sub}</span> : null}
    </div>
  );
}

/** The same figures, side by side for the two books. */
export function BookSplit({
  metrics,
  side,
  sideLabel,
}: {
  metrics: EntityMetrics;
  /** Which installments the money column counts. */
  side: PaymentScheduleSide;
  sideLabel: { outstanding: string; overdue: string };
}) {
  return (
    <div className="e3-split">
      {(["agency_commission", "trader_principal"] as CommercialModel[]).map((model) => {
        const b = metrics.books[model];
        const m: MoneySide = side === "buyer" ? b.buyer : b.factory;
        return (
          <section key={model} className={`e3-split-card ${b.deals ? "" : "is-empty"}`}>
            <header>
              <BookChip model={model} />
              <span className="e3-split-title">{BOOK_LABEL[model].long}</span>
            </header>
            {b.deals ? (
              <dl>
                <div><dt>Deals</dt><dd>{b.deals}<small> · {b.active} open</small></dd></div>
                <div><dt>Order value</dt><dd>{money(b.orderValueUsd)}</dd></div>
                <div><dt>{sideLabel.outstanding}</dt><dd>{money(m.outstandingUsd)}</dd></div>
                <div><dt>{sideLabel.overdue}</dt><dd className={m.overdueUsd ? "is-bad" : ""}>{money(m.overdueUsd)}</dd></div>
              </dl>
            ) : (
              <p className="e3-muted">No deals in this book.</p>
            )}
          </section>
        );
      })}
    </div>
  );
}

export function StageBar({ metrics }: { metrics: EntityMetrics }) {
  const order = Object.keys(STAGE_LABELS) as (keyof typeof STAGE_LABELS)[];
  const rows = order
    .map((stage) => ({ stage, count: metrics.stages.find((s) => s.stage === stage)?.count || 0 }))
    .filter((r) => r.count);
  const max = Math.max(1, ...rows.map((r) => r.count));
  if (!rows.length) return <p className="e3-muted">No deals.</p>;
  return (
    <ul className="e3-stages">
      {rows.map((r) => (
        <li key={r.stage}>
          <span className="e3-stage-name">{STAGE_LABELS[r.stage]}</span>
          <span className="e3-stage-track"><span style={{ width: `${(r.count / max) * 100}%` }} /></span>
          <span className="e3-stage-n">{r.count}</span>
        </li>
      ))}
    </ul>
  );
}

function sideOutstanding(d: Deal, side: PaymentScheduleSide) {
  let out = 0;
  let overdue = 0;
  const today = new Date().toISOString().slice(0, 10);
  for (const c of d.paymentSchedule?.checkpoints || []) {
    if (c.side !== side || c.status === "waived" || c.status === "received") continue;
    out += c.amountUsd || 0;
    const due = c.dueDate?.slice(0, 10);
    if (c.status === "overdue" || (due && due < today)) overdue += c.amountUsd || 0;
  }
  return { out, overdue };
}

type SortKey = "last" | "value" | "overdue" | "stage";

/** Every deal of the entity, newest first; sortable. */
export function DealTable({
  deals,
  side,
  warnCount,
  extra,
}: {
  deals: Deal[];
  side: PaymentScheduleSide;
  /** Warnings per deal id. */
  warnCount: Map<string, number>;
  /** Optional extra column (e.g. the counterparty or the person's role). */
  extra?: { label: string; render: (d: Deal) => ReactNode };
}) {
  const [sort, setSort] = useState<SortKey>("last");
  const [showClosed, setShowClosed] = useState(true);
  const rows = useMemo(() => {
    const list = deals
      .filter((d) => showClosed || d.stage !== "closed")
      .map((d) => ({ d, last: dealLastActivity(d) || "", value: dealValueUsd(d), ...sideOutstanding(d, side) }));
    const stageIdx = Object.keys(STAGE_LABELS);
    list.sort((a, b) => {
      if (sort === "value") return b.value - a.value;
      if (sort === "overdue") return b.overdue - a.overdue || b.out - a.out;
      if (sort === "stage") return stageIdx.indexOf(a.d.stage) - stageIdx.indexOf(b.d.stage);
      return b.last.localeCompare(a.last);
    });
    return list;
  }, [deals, side, sort, showClosed]);
  const closed = deals.filter((d) => d.stage === "closed").length;
  const th = (key: SortKey, label: string, num = false) => (
    <th className={num ? "is-num" : ""}>
      <button type="button" className={`e3-sort ${sort === key ? "is-on" : ""}`} onClick={() => setSort(key)}>
        {label}
        {sort === key ? <ArrowDown className="h-3 w-3" aria-hidden /> : null}
      </button>
    </th>
  );
  return (
    <div>
      {closed ? (
        <label className="e3-toggle">
          <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />
          Show {closed} closed
        </label>
      ) : null}
      <div className="e3-table-wrap">
        <table className="e3-table">
          <thead>
            <tr>
              <th>Deal</th>
              <th>Book</th>
              {th("stage", "Stage")}
              {extra ? <th>{extra.label}</th> : null}
              {th("value", "Value", true)}
              {th("overdue", side === "buyer" ? "To collect" : "To pay", true)}
              <th className="is-num">Warnings</th>
              {th("last", "Last mail")}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ d, last, value, out, overdue }) => {
              const w = warnCount.get(d.id) || 0;
              return (
                <tr key={d.id} className={d.stage === "closed" ? "is-closed" : ""}>
                  <td>
                    <Link href={dealLink(d)} className="e3-deal">
                      <span className="e3-code">{d.code}</span>
                      <span className="e3-title">{d.title}</span>
                    </Link>
                  </td>
                  <td><BookChip model={dealCommercialModel(d)} /></td>
                  <td>{STAGE_LABELS[d.stage]}</td>
                  {extra ? <td>{extra.render(d)}</td> : null}
                  <td className="is-num">{money(value)}</td>
                  <td className="is-num">
                    {money(out)}
                    {overdue ? <small className="is-bad"> {money(overdue)} late</small> : null}
                  </td>
                  <td className="is-num">{w ? <span className="e3-warn-n">{w}</span> : <span className="e3-muted">—</span>}</td>
                  <td className="e3-nowrap" title={last}>{ago(last)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length ? <p className="e3-muted e3-pad">No deals.</p> : null}
      </div>
    </div>
  );
}

export function warnCountByDeal(metrics: EntityMetrics) {
  const m = new Map<string, number>();
  for (const w of metrics.warnings) if (w.dealId) m.set(w.dealId, (m.get(w.dealId) || 0) + 1);
  return m;
}

export function Panel({ title, meta, children, className }: { title: string; meta?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`e3-panel ${className || ""}`}>
      <header className="e3-panel-head">
        <h2>{title}</h2>
        {meta ? <span className="e3-muted">{meta}</span> : null}
      </header>
      {children}
    </section>
  );
}

export function WarningsPanel({ metrics }: { metrics: EntityMetrics }) {
  return (
    <Panel
      title="Early warnings"
      meta={metrics.warnings.length ? `${metrics.warnings.length} open${metrics.critical ? `, ${metrics.critical} critical` : ""}` : "none open"}
    >
      {metrics.warnings.length ? <WindowedWarnings rows={metrics.warnings} limit={8} /> : <p className="e3-muted">Nothing needs attention on these deals.</p>}
    </Panel>
  );
}

/* ── List page pieces ─────────────────────────────────────────────────── */

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="e3-search">
      <Search className="h-4 w-4" aria-hidden />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
    </label>
  );
}

export type ListSort<K extends string> = { key: K; dir: "asc" | "desc" };

export function SortHead<K extends string>({
  label,
  k,
  sort,
  setSort,
  num,
}: {
  label: string;
  k: K;
  sort: ListSort<K>;
  setSort: (s: ListSort<K>) => void;
  num?: boolean;
}) {
  const on = sort.key === k;
  return (
    <th className={num ? "is-num" : ""} aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
      <button
        type="button"
        className={`e3-sort ${on ? "is-on" : ""}`}
        onClick={() => setSort({ key: k, dir: on && sort.dir === "desc" ? "asc" : "desc" })}
      >
        {label}
        {on ? sort.dir === "desc" ? <ArrowDown className="h-3 w-3" aria-hidden /> : <ArrowUp className="h-3 w-3" aria-hidden /> : null}
      </button>
    </th>
  );
}

/** Agency / Trader chips with deal counts, for list rows. */
export function BookCounts({ metrics }: { metrics: EntityMetrics }) {
  return (
    <span className="e3-books">
      {(["agency_commission", "trader_principal"] as CommercialModel[]).map((m) =>
        metrics.books[m].deals ? (
          <span key={m} className={`e3-book e3-book-${m === "agency_commission" ? "agency" : "trader"}`}>
            {BOOK_LABEL[m].short} {metrics.books[m].deals}
          </span>
        ) : null,
      )}
    </span>
  );
}
