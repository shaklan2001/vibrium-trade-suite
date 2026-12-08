"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ChevronRight, Search } from "lucide-react";
import { PageHeader } from "@/components/layout/app-shell";
import { Button, Input } from "@/components/ui/primitives";
import { ListSkeleton } from "@/components/ui/loading-block";
import { PaginationBar } from "@/components/ui/pagination";
import { useTradeStore } from "@/lib/trade/store";
import { useVisibleDeals } from "@/lib/trade/useVisibleDeals";
import {
  hydrateMailboxBook,
  friendlyMailboxError,
} from "@/lib/trade/mailboxHydrate";
import { STAGE_LABELS, ALL_STAGES } from "@/types/trade";
import { dealCommercialModel } from "@/lib/trade/commercialModel";
import { Select } from "@/components/ui/select";
import { ModelTag, StageProgress } from "@/components/ops/deal-ui";
import {
  compactUsd,
  dealBuyer,
  dealHeadline,
  dealLastActivity,
  dealSupplier,
  dealValueUsd,
  relativeDay,
} from "@/lib/trade/dealDisplay";

const PAGE_SIZE = 25;

/** Stage groups: one row of tabs above the list (counts and filter in one place). */
const GROUPS = [
  { id: "all", label: "All", stages: null },
  { id: "sourcing", label: "Sourcing", stages: new Set(["requirement", "outreach", "quoting", "selection", "artwork", "samples"]) },
  { id: "production", label: "In production", stages: new Set(["pi_po", "packaging", "production"]) },
  { id: "shipping", label: "Shipping & payment", stages: new Set(["booking", "docs_payment"]) },
] as const;
type GroupId = (typeof GROUPS)[number]["id"];

export default function DealsPage() {
  const deals = useVisibleDeals();
  const createDeal = useTradeStore((s) => s.createDeal);
  const filter = useTradeStore((s) => s.commercialModelFilter);
  const stageFilter = useTradeStore((s) => s.stageFilter);
  const setStageFilter = useTradeStore((s) => s.setStageFilter);
  const productionDueFilter = useTradeStore((s) => s.productionDueFilter);
  const setProductionDueFilter = useTradeStore((s) => s.setProductionDueFilter);
  const searchQuery = useTradeStore((s) => s.dealsSearchQuery);
  const setSearchQuery = useTradeStore((s) => s.setDealsSearchQuery);
  const mailboxStatus = useTradeStore((s) => s.mailboxBookStatus);
  const [page, setPage] = useState(1);
  const [group, setGroup] = useState<GroupId>("all");

  useEffect(() => {
    setPage(1);
  }, [searchQuery, stageFilter, productionDueFilter, filter, group]);

  useEffect(() => {
    if (mailboxStatus === "idle") {
      void hydrateMailboxBook();
    }
  }, [mailboxStatus]);

  const shown = useMemo(() => {
    const g = GROUPS.find((x) => x.id === group)!;
    return g.stages ? deals.filter((d) => (g.stages as Set<string>).has(d.stage)) : deals;
  }, [deals, group]);

  const pageCount = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const pageDeals = useMemo(
    () => shown.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [shown, safePage],
  );

  const [now, setNow] = useState(0);
  useEffect(() => setNow(Date.now()), []);

  const groupCounts = useMemo(() => {
    const counts: Record<GroupId, number> = { all: deals.length, sourcing: 0, production: 0, shipping: 0 };
    for (const d of deals) {
      for (const g of GROUPS) if (g.stages && (g.stages as Set<string>).has(d.stage)) counts[g.id] += 1;
    }
    return counts;
  }, [deals]);

  // Only treat empty as "still loading" when hydrate has not finished.
  const showLoader =
    (mailboxStatus === "idle" || mailboxStatus === "loading") &&
    deals.length === 0;

  return (
    <div>
      <PageHeader
        title="Deal Board"
        description={
          filter === "all"
            ? "Search by deal, party or team email."
            : filter === "trader_principal"
              ? "Trader book (Global Praise)."
              : "Agency commission book (SNSPL)."
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                void hydrateMailboxBook({ force: true }).then((r) => {
                  if (r.error) {
                    toast.error(friendlyMailboxError(r.error));
                    return;
                  }
                  toast.success(`Loaded ${r.count} mailbox deals`);
                });
              }}
            >
              Refresh mailbox
            </Button>
            <Button
              onClick={() => {
                const d = createDeal({
                  title: "New sourcing deal",
                  stage: "requirement",
                });
                window.location.href = `/deals/${d.id}`;
              }}
            >
              New deal
            </Button>
          </div>
        }
      />

      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <label className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search deal, party, email, team (kalpana…)"
            className="pl-9!"
            aria-label="Search deals"
          />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Select<typeof stageFilter>
            variant="chip"
            label="Stage"
            value={stageFilter}
            onChange={setStageFilter}
            aria-label="Filter by stage"
            className="h-10"
            options={[
              { value: "all", label: "All stages" },
              ...ALL_STAGES.map((s) => ({ value: s, label: STAGE_LABELS[s] })),
            ]}
          />
          <Select
            variant="chip"
            label="Due ≤"
            value={String(productionDueFilter)}
            onChange={(v) =>
              setProductionDueFilter(
                v === "all" ? "all" : (Number(v) as 15 | 30 | 45 | 60 | 90),
              )
            }
            aria-label="Production due window"
            className="h-10"
            options={[
              { value: "all", label: "Any" },
              ...[15, 30, 45, 60, 90].map((d) => ({
                value: String(d),
                label: `${d} days`,
              })),
            ]}
          />
        </div>
      </div>

      {showLoader ? (
        <>
          <ListSkeleton rows={8} />
        </>
      ) : (
        <>
          <div className="deal-groups" role="tablist" aria-label="Deals by stage">
            {GROUPS.map((g) => (
              <button
                key={g.id}
                type="button"
                role="tab"
                aria-selected={group === g.id}
                className={group === g.id ? "deal-group is-active" : "deal-group"}
                onClick={() => setGroup(g.id)}
              >
                {g.label}
                <span className="deal-group-count">{groupCounts[g.id].toLocaleString()}</span>
              </button>
            ))}
          </div>

          {shown.length === 0 ? (
            <div className="cc-empty deal-empty">
              <p>
                {searchQuery.trim()
                  ? `No deals match “${searchQuery.trim()}”.`
                  : "No deals match these filters."}
              </p>
              <button
                type="button"
                className="cc-inline-link"
                onClick={() => {
                  setSearchQuery("");
                  void hydrateMailboxBook({ force: true }).then((r) => {
                    if (r.error) toast.error(friendlyMailboxError(r.error));
                    else toast.success(`Loaded ${r.count} mailbox deals`);
                  });
                }}
              >
                Clear search and reload
              </button>
            </div>
          ) : (
            <div className="deal-table">
              <div className="deal-table-head" aria-hidden>
                <span>Deal</span>
                <span>Stage</span>
                <span>Buyer and supplier</span>
                <span className="deal-col-num">Order value</span>
                <span className="deal-col-num">Last activity</span>
              </div>
              <ul className="deal-rows">
                {pageDeals.map((d) => {
                  const buyer = dealBuyer(d);
                  const supplier = dealSupplier(d);
                  const value = dealValueUsd(d);
                  const last = dealLastActivity(d);
                  return (
                    <li key={d.id}>
                      <Link
                        href={`/deals/${encodeURIComponent(d.id)}`}
                        className="deal-row"
                      >
                        <div className="deal-cell-main">
                          <div className="deal-row-top">
                            <span className="deal-code-chip">{d.code}</span>
                            {d.mailboxIngest ? (
                              <ModelTag model={dealCommercialModel(d)} />
                            ) : null}
                          </div>
                          <span className="deal-row-title">{dealHeadline(d)}</span>
                          <span className="deal-row-summary">{d.title}</span>
                        </div>
                        <div className="deal-cell-stage">
                          <StageProgress stage={d.stage} />
                        </div>
                        <div className="deal-cell-parties">
                          <span className={buyer ? "" : "is-missing"} title={buyer ? "Buyer" : "No buyer in the mails yet"}>
                            {buyer || "—"}
                          </span>
                          <span className={supplier ? "" : "is-missing"} title={supplier ? "Supplier" : "No supplier in the mails yet"}>
                            {supplier || "—"}
                          </span>
                        </div>
                        <div className="deal-col-num deal-cell-value">
                          {value ? compactUsd(value) : <span className="is-missing">—</span>}
                        </div>
                        <div className="deal-col-num deal-cell-when">
                          <span>{relativeDay(last, now)}</span>
                          {d.sources.length ? (
                            <span className="deal-row-meta">
                              {d.sources.length} email{d.sources.length === 1 ? "" : "s"}
                            </span>
                          ) : null}
                        </div>
                        <ChevronRight className="deal-row-chevron" aria-hidden />
                      </Link>
                    </li>
                  );
                })}
              </ul>
              <PaginationBar
                page={safePage}
                pageSize={PAGE_SIZE}
                total={shown.length}
                onPageChange={setPage}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
