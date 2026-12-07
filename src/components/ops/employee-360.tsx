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
  useBook,
  warnCountByDeal,
  type ListSort,
} from "@/components/ops/entity-360";
import { usePeopleMap, type PeopleMap } from "@/components/ops/people-map";
import { COMMERCIAL_MODEL_OPTIONS, filterDealsByCommercialModel } from "@/lib/trade/commercialModel";
import { collectEarlyWarnings } from "@/lib/trade/earlyWarnings";
import {
  buildPartyIndex,
  entityMetrics,
  partyHref,
  peopleKey,
  type PartyKind,
} from "@/lib/trade/entity360";
import type { Deal } from "@/types/trade";

/** A person's deals in the book: owned and involved (involved excludes owned). */
function personDeals(p: PeopleMap | null, id: string, byKey: Map<string, Deal>) {
  const m = p?.map[id];
  if (!m) return { owned: [] as Deal[], involved: [] as Deal[] };
  const pick = (keys: string[]) => keys.map((k) => byKey.get(k)).filter((d): d is Deal => Boolean(d));
  return { owned: pick(m.owner), involved: pick(m.involved) };
}

function useDealsByKey(deals: Deal[]) {
  return useMemo(() => new Map(deals.map((d) => [peopleKey(d), d])), [deals]);
}

type ListKey = "name" | "owned" | "open" | "collect" | "overdue" | "warnings" | "last";

/* ── List ─────────────────────────────────────────────────────────────── */

export function EmployeeList() {
  const { deals, filter, loading } = useBook();
  const people = usePeopleMap();
  const [q, setQ] = useState("");
  const [showShared, setShowShared] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [sort, setSort] = useState<ListSort<ListKey>>({ key: "owned", dir: "desc" });

  const bookDeals = useMemo(() => filterDealsByCommercialModel(deals, filter), [deals, filter]);
  const byKey = useDealsByKey(bookDeals);
  const warnByDeal = useMemo(() => {
    const m = new Map<string, number>();
    for (const w of collectEarlyWarnings(bookDeals)) if (w.dealId) m.set(w.dealId, (m.get(w.dealId) || 0) + 1);
    return m;
  }, [bookDeals]);

  const rows = useMemo(() => {
    if (!people.data) return [];
    return people.data.people.map((p) => {
      const { owned, involved } = personDeals(people.data, p.id, byKey);
      const m = entityMetrics(owned, { warnings: false });
      const warnings = owned.reduce((n, d) => n + (warnByDeal.get(d.id) || 0), 0);
      return { p, owned, involved, m, warnings };
    });
  }, [people.data, byKey, warnByDeal]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = rows.filter(
      (r) =>
        (showShared || r.p.kind !== "shared") &&
        (showInactive || r.p.isActive) &&
        (!needle || r.p.name.toLowerCase().includes(needle) || r.p.emails.some((e) => e.includes(needle))),
    );
    const val = (r: (typeof rows)[number]): number | string => {
      switch (sort.key) {
        case "name": return r.p.name.toLowerCase();
        case "owned": return r.m.active;
        case "open": return r.m.openValueUsd;
        case "collect": return r.m.buyer.outstandingUsd;
        case "overdue": return r.m.buyer.overdueUsd;
        case "warnings": return r.warnings;
        case "last": return r.p.lastSentAt || "";
      }
    };
    list.sort((a, b) => {
      const x = val(a);
      const y = val(b);
      const cmp = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      return (sort.dir === "asc" ? cmp : -cmp) || b.owned.length - a.owned.length;
    });
    return list;
  }, [rows, q, showShared, showInactive, sort]);

  const bookLabel = COMMERCIAL_MODEL_OPTIONS.find((o) => o.id === filter)?.label || "All models";
  const persons = rows.filter((r) => r.p.kind !== "shared");
  const active = persons.filter((r) => r.p.isActive).length;
  const unowned = bookDeals.filter((d) => d.stage !== "closed" && !rows.some((r) => r.owned.includes(d))).length;

  return (
    <div className="e3">
      <PageHeader
        title="Employee 360"
        description="Every team member with the deals they own, the money on those deals, and what needs their attention — Agency and Trader books side by side."
      />
      <p className="e3-scope">
        Book: <strong>{bookLabel}</strong> · owners come from the mail (replies and To, never Cc). Edit people in{" "}
        <Link href="/mailbox/people">Team &amp; deals</Link>.
      </p>
      {people.error ? <p className="e3-error" role="alert">{people.error}</p> : null}

      <div className="e3-kpis">
        <Kpi label="Active people" value={active} sub={`${persons.length} on the team`} />
        <Kpi label="Open deals owned" value={rows.reduce((n, r) => n + r.m.active, 0).toLocaleString()} />
        <Kpi label="Open deals with no owner" value={unowned.toLocaleString()} tone={unowned ? "warning" : undefined} />
        <Kpi label="Warnings on owned deals" value={rows.reduce((n, r) => n + r.warnings, 0).toLocaleString()} />
      </div>

      <div className="e3-toolbar">
        <SearchBox value={q} onChange={setQ} placeholder="Search people" />
        <label className="e3-toggle">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
          Show inactive
        </label>
        <label className="e3-toggle">
          <input type="checkbox" checked={showShared} onChange={(e) => setShowShared(e.target.checked)} />
          Show shared mailboxes
        </label>
        <span className="e3-muted">{shown.length} shown</span>
      </div>

      {(people.loading || loading) && !rows.length ? (
        <ListSkeleton rows={8} />
      ) : (
        <div className="e3-table-wrap">
          <table className="e3-table">
            <thead>
              <tr>
                <SortHead label="Person" k="name" sort={sort} setSort={setSort} />
                <th>Books</th>
                <SortHead label="Owns (open)" k="owned" sort={sort} setSort={setSort} num />
                <SortHead label="Open value" k="open" sort={sort} setSort={setSort} num />
                <SortHead label="To collect" k="collect" sort={sort} setSort={setSort} num />
                <SortHead label="Buyer overdue" k="overdue" sort={sort} setSort={setSort} num />
                <SortHead label="Warnings" k="warnings" sort={sort} setSort={setSort} num />
                <SortHead label="Last sent" k="last" sort={sort} setSort={setSort} />
              </tr>
            </thead>
            <tbody>
              {shown.map(({ p, m, involved, warnings }) => {
                const overdue = m.buyer.overdueUsd;
                return (
                  <tr key={p.id} className={p.isActive ? "" : "is-closed"}>
                    <td>
                      <Link href={`/employees/${encodeURIComponent(p.id)}`} className="e3-name">{p.name}</Link>
                      <small className="e3-muted">
                        {" "}
                        {p.title || p.emails[0]}
                        {p.kind === "shared" ? " · shared" : ""}
                        {!p.isActive ? " · inactive" : ""}
                      </small>
                    </td>
                    <td><BookCounts metrics={m} /></td>
                    <td className="is-num">{m.active}<small className="e3-muted"> · on {involved.length}</small></td>
                    <td className="is-num">{money(m.openValueUsd)}</td>
                    <td className="is-num">{money(m.buyer.outstandingUsd)}</td>
                    <td className={`is-num ${overdue ? "is-bad" : ""}`}>{money(overdue)}</td>
                    <td className="is-num">{warnings ? <span className="e3-warn-n">{warnings}</span> : <span className="e3-muted">—</span>}</td>
                    <td className="e3-nowrap">{ago(p.lastSentAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!shown.length ? <p className="e3-muted e3-pad">No people match.</p> : null}
        </div>
      )}
    </div>
  );
}

/* ── Profile ──────────────────────────────────────────────────────────── */

function TopParties({ deals, kind }: { deals: Deal[]; kind: PartyKind }) {
  const list = useMemo(
    () => buildPartyIndex(deals, kind).map((e) => ({ key: e.key, name: e.name, n: e.deals.length })).sort((a, b) => b.n - a.n),
    [deals, kind],
  );
  if (!list.length) return <p className="e3-muted">None named on these deals.</p>;
  return (
    <ul className="e3-links">
      {list.slice(0, 8).map((o) => (
        <li key={o.key}>
          <Link href={partyHref(kind, o.key)}>{o.name}</Link>
          <span className="e3-muted">{o.n} deal{o.n === 1 ? "" : "s"}</span>
        </li>
      ))}
    </ul>
  );
}

export function EmployeeProfile({ personId }: { personId: string }) {
  const id = decodeURIComponent(personId);
  const { deals, loading } = useBook();
  const people = usePeopleMap();
  const byKey = useDealsByKey(deals);
  const person = people.data?.people.find((p) => p.id === id) || null;
  const { owned, involved } = useMemo(() => personDeals(people.data, id, byKey), [people.data, id, byKey]);
  const metrics = useMemo(() => entityMetrics(owned), [owned]);
  const all = useMemo(() => [...owned, ...involved], [owned, involved]);
  const ownedIds = useMemo(() => new Set(owned.map((d) => d.id)), [owned]);
  const warnCount = useMemo(() => warnCountByDeal(metrics), [metrics]);

  const back = (
    <Link href="/employees" className="e3-back">
      <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> All people
    </Link>
  );
  if (!person) {
    return (
      <div className="e3">
        {back}
        {people.loading || loading ? <ListSkeleton rows={6} /> : <p className="e3-muted e3-pad">{people.error || "This person is not on the team list."}</p>}
      </div>
    );
  }

  return (
    <div className="e3">
      {back}
      <PageHeader
        title={person.name}
        description={`Employee 360 · ${person.title || person.emails[0]}${person.kind === "shared" ? " · shared mailbox" : ""} · ${person.isActive ? "active" : "inactive"} · last sent ${ago(person.lastSentAt)}`}
      />
      <p className="e3-aliases">
        {person.emails.join(" · ")} · <Link href="/mailbox/people">Edit in Team &amp; deals</Link>
      </p>

      <div className="e3-kpis">
        <Kpi label="Deals owned (open)" value={metrics.active} sub={`works on ${involved.length} more`} />
        <Kpi label="Open order value" value={money(metrics.openValueUsd)} />
        <Kpi
          label="To collect from buyers"
          value={money(metrics.buyer.outstandingUsd)}
          sub={metrics.buyer.overdueUsd ? `${money(metrics.buyer.overdueUsd)} overdue` : "nothing overdue"}
          tone={metrics.buyer.overdueUsd ? "danger" : undefined}
        />
        <Kpi
          label="To pay factories"
          value={money(metrics.factory.outstandingUsd)}
          sub={metrics.factory.overdueUsd ? `${money(metrics.factory.overdueUsd)} late` : "nothing late"}
          tone={metrics.factory.overdueUsd ? "warning" : undefined}
        />
        <Kpi label="Warnings" value={metrics.warnings.length} sub={metrics.critical ? `${metrics.critical} critical` : undefined} tone={metrics.critical ? "danger" : metrics.warnings.length ? "warning" : undefined} />
      </div>

      <h2 className="e3-h2">By book (deals owned)</h2>
      <BookSplit metrics={metrics} side="buyer" sideLabel={{ outstanding: "To collect", overdue: "Overdue" }} />

      <div className="e3-grid">
        <WarningsPanel metrics={metrics} />
        <div className="e3-stack">
          <Panel title="Pipeline by stage" meta="owned">
            <StageBar metrics={metrics} />
          </Panel>
          <Panel title="Customers handled">
            <TopParties deals={owned} kind="customer" />
          </Panel>
          <Panel title="Vendors handled">
            <TopParties deals={owned} kind="vendor" />
          </Panel>
        </div>
      </div>

      <h2 className="e3-h2">Deals</h2>
      <DealTable
        deals={all}
        side="buyer"
        warnCount={warnCount}
        extra={{
          label: "Role",
          render: (d) => (ownedIds.has(d.id) ? <span className="e3-role e3-role-owner">Owner</span> : <span className="e3-role">Involved</span>),
        }}
      />
    </div>
  );
}
