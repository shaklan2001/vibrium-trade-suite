"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/app-shell";
import { ListSkeleton } from "@/components/ui/loading-block";
import {
  BookCounts,
  BookSplit,
  DealTable,
  Kpi,
  Panel,
  SearchBox,
  SortHead,
  StageBar,
  WarningsPanel,
  ago,
  money,
  shortDay,
  useBook,
  warnCountByDeal,
  type ListSort,
} from "@/components/ops/entity-360";
import { ownerByDeal, usePeopleMap } from "@/components/ops/people-map";
import { COMMERCIAL_MODEL_OPTIONS, filterDealsByCommercialModel } from "@/lib/trade/commercialModel";
import { collectEarlyWarnings } from "@/lib/trade/earlyWarnings";
import {
  buildPartyIndex,
  counterparties,
  entityMetrics,
  findParty,
  partyHref,
  partyKey,
  peopleKey,
  sideMoney,
  PARTY_ROLE,
  type PartyKind,
} from "@/lib/trade/entity360";
import { friendlyMailboxError } from "@/lib/trade/mailboxHydrate";

const COPY: Record<PartyKind, {
  title: string;
  one: string;
  many: string;
  lede: string;
  outstanding: string;
  overdue: string;
  other: string;
}> = {
  customer: {
    title: "Customer 360",
    one: "customer",
    many: "customers",
    lede: "Every buyer with their deals, order value, what they still owe, and what needs attention — Agency and Trader books side by side.",
    outstanding: "To collect",
    overdue: "Overdue",
    other: "Vendors",
  },
  vendor: {
    title: "Vendor 360",
    one: "vendor",
    many: "vendors",
    lede: "Every factory with their deals, order value, what is still to be paid to them, and what needs attention — Agency and Trader books side by side.",
    outstanding: "To pay",
    overdue: "Payment late",
    other: "Customers",
  },
};

type ListKey = "name" | "deals" | "open" | "outstanding" | "overdue" | "warnings" | "last";

/* ── List ─────────────────────────────────────────────────────────────── */

export function PartyList({ kind }: { kind: PartyKind }) {
  const c = COPY[kind];
  const { deals, filter, loading, status, error } = useBook();
  const [q, setQ] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [sort, setSort] = useState<ListSort<ListKey>>({ key: "open", dir: "desc" });

  const bookDeals = useMemo(() => filterDealsByCommercialModel(deals, filter), [deals, filter]);
  const warnByDeal = useMemo(() => {
    const m = new Map<string, number>();
    for (const w of collectEarlyWarnings(bookDeals)) if (w.dealId) m.set(w.dealId, (m.get(w.dealId) || 0) + 1);
    return m;
  }, [bookDeals]);
  const rows = useMemo(
    () =>
      buildPartyIndex(bookDeals, kind).map((e) => {
        const m = entityMetrics(e.deals, { warnings: false });
        const s = sideMoney(m, kind);
        const warnings = e.deals.reduce((n, d) => n + (warnByDeal.get(d.id) || 0), 0);
        return { e, m, s, warnings };
      }),
    [bookDeals, kind, warnByDeal],
  );

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const nk = partyKey(needle);
    const list = rows.filter(
      (r) =>
        (!onlyOpen || r.m.active > 0) &&
        (!needle || r.e.name.toLowerCase().includes(needle) || (nk && r.e.key.includes(nk)) || r.e.aliases.some((a) => a.toLowerCase().includes(needle))),
    );
    const val = (r: (typeof rows)[number]): number | string => {
      switch (sort.key) {
        case "name": return r.e.name.toLowerCase();
        case "deals": return r.m.total;
        case "open": return r.m.openValueUsd;
        case "outstanding": return r.s.outstandingUsd;
        case "overdue": return r.s.overdueUsd;
        case "warnings": return r.warnings;
        case "last": return r.m.lastActivity || "";
      }
    };
    list.sort((a, b) => {
      const x = val(a);
      const y = val(b);
      const cmp = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      return (sort.dir === "asc" ? cmp : -cmp) || b.m.total - a.m.total;
    });
    return list;
  }, [rows, q, onlyOpen, sort]);

  const totals = useMemo(() => {
    let open = 0, outstanding = 0, overdue = 0, active = 0, late = 0;
    for (const r of rows) {
      open += r.m.openValueUsd;
      outstanding += r.s.outstandingUsd;
      overdue += r.s.overdueUsd;
      if (r.m.active) active += 1;
      if (r.s.overdueUsd) late += 1;
    }
    return { open, outstanding, overdue, active, late };
  }, [rows]);

  const bookLabel = COMMERCIAL_MODEL_OPTIONS.find((o) => o.id === filter)?.label || "All models";

  return (
    <div className="e3">
      <PageHeader title={c.title} description={c.lede} />
      <p className="e3-scope">
        Book: <strong>{bookLabel}</strong> · switch Agency / Trader in the top bar. Each {c.one}&apos;s page shows both books.
      </p>
      {status === "error" && error ? <p className="e3-error" role="alert">{friendlyMailboxError(error)}</p> : null}

      <div className="e3-kpis">
        <Kpi label={`Active ${c.many}`} value={totals.active.toLocaleString()} sub={`${rows.length.toLocaleString()} in the book`} />
        <Kpi label="Open order value" value={money(totals.open)} />
        <Kpi label={c.outstanding} value={money(totals.outstanding)} />
        <Kpi label={c.overdue} value={money(totals.overdue)} sub={totals.late ? `${totals.late} ${totals.late === 1 ? c.one : c.many}` : undefined} tone={totals.overdue ? "danger" : undefined} />
      </div>

      <div className="e3-toolbar">
        <SearchBox value={q} onChange={setQ} placeholder={`Search ${c.many}`} />
        <label className="e3-toggle">
          <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />
          Only with open deals
        </label>
        <span className="e3-muted">{shown.length.toLocaleString()} shown</span>
      </div>

      {loading && !rows.length ? (
        <ListSkeleton rows={8} />
      ) : (
        <div className="e3-table-wrap">
          <table className="e3-table">
            <thead>
              <tr>
                <SortHead label={c.title.replace(" 360", "")} k="name" sort={sort} setSort={setSort} />
                <th>Books</th>
                <SortHead label="Deals" k="deals" sort={sort} setSort={setSort} num />
                <SortHead label="Open value" k="open" sort={sort} setSort={setSort} num />
                <SortHead label={c.outstanding} k="outstanding" sort={sort} setSort={setSort} num />
                <SortHead label={c.overdue} k="overdue" sort={sort} setSort={setSort} num />
                <SortHead label="Warnings" k="warnings" sort={sort} setSort={setSort} num />
                <SortHead label="Last mail" k="last" sort={sort} setSort={setSort} />
              </tr>
            </thead>
            <tbody>
              {shown.map(({ e, m, s, warnings }) => (
                <tr key={e.key}>
                  <td>
                    <Link href={partyHref(kind, e.key)} className="e3-name">{e.name}</Link>
                    {e.aliases.length ? <small className="e3-muted"> +{e.aliases.length} spelling{e.aliases.length === 1 ? "" : "s"}</small> : null}
                  </td>
                  <td><BookCounts metrics={m} /></td>
                  <td className="is-num">{m.active}<small className="e3-muted"> / {m.total}</small></td>
                  <td className="is-num">{money(m.openValueUsd)}</td>
                  <td className="is-num">{money(s.outstandingUsd)}</td>
                  <td className={`is-num ${s.overdueUsd ? "is-bad" : ""}`}>{money(s.overdueUsd)}</td>
                  <td className="is-num">{warnings ? <span className="e3-warn-n">{warnings}</span> : <span className="e3-muted">—</span>}</td>
                  <td className="e3-nowrap">{ago(m.lastActivity)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!shown.length ? <p className="e3-muted e3-pad">No {c.many} match.</p> : null}
        </div>
      )}
    </div>
  );
}

/* ── Profile ──────────────────────────────────────────────────────────── */

export function PartyProfile({ kind, partyId }: { kind: PartyKind; partyId: string }) {
  const c = COPY[kind];
  const key = decodeURIComponent(partyId);
  const { deals, loading } = useBook();
  const people = usePeopleMap();
  // Both books, always: the split is the point of the page.
  const entry = useMemo(() => findParty(buildPartyIndex(deals, kind), key), [deals, kind, key]);
  const metrics = useMemo(() => (entry ? entityMetrics(entry.deals) : null), [entry]);
  const warnCount = useMemo(() => (metrics ? warnCountByDeal(metrics) : new Map<string, number>()), [metrics]);
  const others = useMemo(() => (entry ? counterparties(entry.deals, kind) : []), [entry, kind]);
  const otherName = useMemo(() => {
    const role = PARTY_ROLE[kind === "customer" ? "vendor" : "customer"];
    return (d: (typeof deals)[number]) => d.parties.find((p) => p.role === role)?.name?.split(/[\n,]/)[0] || "—";
  }, [kind]);
  const team = useMemo(() => {
    if (!entry || !people.data) return [];
    const owners = ownerByDeal(people.data);
    const count = new Map<string, number>();
    for (const d of entry.deals) {
      const o = owners.get(peopleKey(d));
      if (o) count.set(o, (count.get(o) || 0) + 1);
    }
    return [...count]
      .map(([id, n]) => ({ id, n, name: people.data!.people.find((p) => p.id === id)?.name || id }))
      .sort((a, b) => b.n - a.n);
  }, [entry, people.data]);

  const back = (
    <Link href={kind === "customer" ? "/customers" : "/vendors"} className="e3-back">
      <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> All {c.many}
    </Link>
  );

  if (!entry || !metrics) {
    return (
      <div className="e3">
        {back}
        {loading ? <ListSkeleton rows={6} /> : <p className="e3-muted e3-pad">This {c.one} is not in the book (no deal in the last year).</p>}
      </div>
    );
  }

  const s = sideMoney(metrics, kind);
  const side = kind === "customer" ? "buyer" : "factory";

  return (
    <div className="e3">
      {back}
      <PageHeader title={entry.name} description={`${c.title} · ${metrics.total} deal${metrics.total === 1 ? "" : "s"} · last mail ${ago(metrics.lastActivity)}`} />
      {entry.aliases.length ? (
        <p className="e3-aliases">
          Also written as: {entry.aliases.slice(0, 6).join(" · ")}
          {entry.aliases.length > 6 ? ` · +${entry.aliases.length - 6} more` : ""}
        </p>
      ) : null}

      <div className="e3-kpis">
        <Kpi label="Open deals" value={metrics.active} sub={`${metrics.closed} closed`} />
        <Kpi label="Open order value" value={money(metrics.openValueUsd)} sub={`${money(metrics.lifetimeValueUsd)} all deals`} />
        <Kpi label={c.outstanding} value={money(s.outstandingUsd)} sub={s.nextDue ? `next due ${shortDay(s.nextDue)}` : undefined} />
        <Kpi label={c.overdue} value={money(s.overdueUsd)} tone={s.overdueUsd ? "danger" : "good"} />
        <Kpi label="Warnings" value={metrics.warnings.length} sub={metrics.critical ? `${metrics.critical} critical` : undefined} tone={metrics.critical ? "danger" : metrics.warnings.length ? "warning" : undefined} />
      </div>

      <h2 className="e3-h2">By book</h2>
      <BookSplit metrics={metrics} side={side} sideLabel={{ outstanding: c.outstanding, overdue: c.overdue }} />

      <div className="e3-grid">
        <WarningsPanel metrics={metrics} />
        <div className="e3-stack">
          <Panel title="Pipeline by stage">
            <StageBar metrics={metrics} />
          </Panel>
          <Panel title={c.other} meta={others.length ? `${others.length}` : undefined}>
            {others.length ? (
              <ul className="e3-links">
                {others.slice(0, 10).map((o) => (
                  <li key={o.key}>
                    <Link href={partyHref(o.kind, o.key)}>{o.name}</Link>
                    <span className="e3-muted">{o.deals} deal{o.deals === 1 ? "" : "s"}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="e3-muted">None named on these deals.</p>
            )}
          </Panel>
          <Panel title="Team handling" meta="deal owners, from the mail">
            {people.loading ? <p className="e3-muted">Loading…</p> : null}
            {team.length ? (
              <ul className="e3-links">
                {team.slice(0, 8).map((t) => (
                  <li key={t.id}>
                    <Link href={`/employees/${encodeURIComponent(t.id)}`}>{t.name}</Link>
                    <span className="e3-muted">owns {t.n}</span>
                  </li>
                ))}
              </ul>
            ) : !people.loading ? (
              <p className="e3-muted">No owner found yet.</p>
            ) : null}
          </Panel>
        </div>
      </div>

      <h2 className="e3-h2">Deals</h2>
      <DealTable deals={entry.deals} side={side} warnCount={warnCount} extra={{ label: kind === "customer" ? "Vendor" : "Customer", render: otherName }} />
    </div>
  );
}
