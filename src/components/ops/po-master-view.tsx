"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/layout/app-shell";
import { Badge, Card, Input } from "@/components/ui/primitives";
import { Select } from "@/components/ui/select";
import { ListSkeleton } from "@/components/ui/loading-block";
import { PaginationBar } from "@/components/ui/pagination";
import { KpiTile } from "@/components/ops/command-center-ui";
import { useHashTab } from "@/lib/useHashTab";
import type { PoMasterRow, PoMasterSheet } from "@/lib/trade/poMasterTypes";
import { journeyDay } from "@/lib/trade/orderJourney";
import { poJourney } from "@/lib/trade/poJourney";

const TABS = [
  "headers",
  "lines",
  "documents",
  "payments",
  "commission",
  "discrepancies",
  "review",
  "coverage",
] as const satisfies readonly PoMasterSheet[];

const TAB_LABEL: Record<(typeof TABS)[number], string> = {
  headers: "Orders",
  lines: "Lines",
  documents: "Documents",
  payments: "Payments",
  commission: "Commission",
  discrepancies: "Discrepancies",
  review: "Review queue",
  coverage: "Coverage",
};

const COLUMNS: Record<(typeof TABS)[number], string[]> = {
  headers: ["order_no", "po_no_as_written", "buyer_po_no", "trader_po_no", "po_id", "business_line", "buyer_id", "vendor_id", "status", "next_step", "buyer_side_value", "invoice_value", "po_document", "fraud_risk"],
  lines: ["po_id", "line_no", "sku_id", "item_as_written", "qty_ordered", "buyer_unit_price", "factory_unit_price", "invoice_unit_price", "qty_shipped"],
  documents: ["po_id", "doc_type", "doc_no", "doc_date", "file_name", "amount", "link_confidence"],
  payments: ["po_id", "payment_id", "leg", "received_or_paid_amount", "currency", "proof_type", "allocation", "link_confidence", "payer", "payee"],
  commission: ["po_id", "billed_to_party_id", "rate", "commission_amount", "currency", "invoiced", "received", "balance"],
  discrepancies: ["po_id", "type", "buyer_po_value", "pi_value", "factory_invoice_value", "resolved"],
  review: ["review_id", "po_id", "record_type", "candidates", "reason", "confidence"],
  coverage: ["metric", "value", "notes"],
};

interface ListPayload {
  sheet: PoMasterSheet;
  page: number;
  pageSize: number;
  total: number;
  rows: PoMasterRow[];
  coverage: PoMasterRow[];
  books: string[];
  statuses: string[];
}

function cellText(value: string | number | null | undefined): string {
  if (value == null || value === "") return "—";
  return String(value);
}

function coverageValue(rows: PoMasterRow[], metric: string): string {
  const hit = rows.find((row) => String(row.metric) === metric);
  return hit?.value == null ? "—" : String(hit.value);
}

function everydayPo(row: PoMasterRow | undefined): string {
  if (!row) return "—";
  const buyer = row.buyer_po_no == null ? "" : String(row.buyer_po_no).trim();
  const trader = row.trader_po_no == null ? "" : String(row.trader_po_no).trim();
  const written = row.po_no_as_written == null ? "" : String(row.po_no_as_written).trim();
  return buyer || trader || written || String(row.po_id || "—");
}

function statusTone(status: string): "neutral" | "success" | "warning" | "danger" | "info" {
  if (status === "Paid" || status === "Closed") return "success";
  if (status === "Disputed" || status === "Cancelled") return "danger";
  if (status === "Partially paid" || status === "Commission pending") return "warning";
  if (status === "Shipped" || status === "Invoiced") return "info";
  return "neutral";
}

/** The PO's next step and when it is due, from its status and PO date. */
function NextStepCell({ row }: { row: PoMasterRow }) {
  const j = poJourney(row);
  if (j.closed || !j.current) return <span className="text-[var(--muted)]">Closed</span>;
  const c = j.current;
  return (
    <span className="oj-next-cell">
      <span>{c.def.label}</span>
      <small className={c.lateDays ? "oj-red" : undefined}>
        {c.expected ? (c.lateDays ? `Late ${c.lateDays} d` : `Due ${journeyDay(c.expected)}`) : "No PO date"}
      </small>
    </span>
  );
}

/** "po_no_as_written" → "PO no as written": sentence case, acronyms kept. */
function columnLabel(col: string): string {
  const words = col.split("_").map((w) => (/^(po|pi|id|sku)$/.test(w) ? w.toUpperCase() : w));
  const text = words.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const ONE_LINE = new Set(["po_id", "buyer_id", "vendor_id", "status", "doc_date", "payment_id", "review_id", "sku_id"]);

function poHref(poId: string): string {
  return `/po-master/${encodeURIComponent(poId)}`;
}

export function PoMasterView() {
  const router = useRouter();
  const [tab, setTab] = useHashTab(TABS);
  const [query, setQuery] = useState("");
  const [book, setBook] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [list, setList] = useState<ListPayload | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams({
      sheet: tab,
      page: String(page),
      pageSize: "50",
    });
    if (query.trim()) params.set("q", query.trim());
    if (book) params.set("book", book);
    if (status) params.set("status", status);
    try {
      const res = await fetch(`/api/po-master?${params}`, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || "Could not load PO Master.");
      setList(body as ListPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load PO Master.");
      setList(null);
    } finally {
      setLoading(false);
    }
  }, [tab, page, query, book, status]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    setPage(1);
  }, [tab, query, book, status]);

  const coverage = list?.coverage;
  const columns = COLUMNS[tab];

  const kpis = useMemo(() => {
    const rows = coverage || [];
    return [
      { label: "Orders", value: coverageValue(rows, "orders_found") },
      { label: "Formal POs", value: coverageValue(rows, "formal_pos") },
      { label: "PO missing", value: coverageValue(rows, "orders_opened_from_invoice_or_bl_only") },
      { label: "Lines mapped", value: `${coverageValue(rows, "pct_lines_mapped_to_sku_id")}%` },
    ];
  }, [coverage]);

  return (
    <div>
      <PageHeader
        title="PO Master"
        description="Every SNSPL order from the first commercial document to settlement. Open a PO to see its lines, documents, payments, and mapping."
      />

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {kpis.map((kpi) => (
          <KpiTile key={kpi.label} label={kpi.label} value={kpi.value} />
        ))}
      </div>

      <div className="deal-tabs mb-4" role="tablist" aria-label="PO Master sections">
        {TABS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "deal-tab is-active" : "deal-tab"}
            onClick={() => setTab(id)}
          >
            {TAB_LABEL[id]}
          </button>
        ))}
      </div>

      {tab !== "coverage" ? (
        <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <label className="min-w-[220px] flex-1">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search PO number, buyer, SKU, invoice…"
              aria-label="Search PO Master"
            />
          </label>
          <Select
            variant="chip"
            label="Book"
            value={book || "all"}
            onChange={(next) => setBook(next === "all" ? "" : next)}
            aria-label="Filter by book"
            className="h-10"
            options={[
              { value: "all", label: "All books" },
              ...(list?.books || []).map((item) => ({
                value: item,
                label: item.charAt(0).toUpperCase() + item.slice(1),
              })),
            ]}
          />
          <Select
            variant="chip"
            label="Status"
            value={status || "all"}
            onChange={(next) => setStatus(next === "all" ? "" : next)}
            aria-label="Filter by status"
            className="h-10"
            options={[
              { value: "all", label: "All statuses" },
              ...(list?.statuses || []).map((item) => ({ value: item, label: item })),
            ]}
          />
        </div>
      ) : null}

      {error ? (
        <Card className="mb-4 p-4">
          <p className="text-sm text-[var(--critical)]">{error}</p>
        </Card>
      ) : null}

      {loading && !list ? <ListSkeleton rows={8} /> : null}

      {list ? (
        <>
          <div className="e3-table-wrap oj-scroll">
            <table className="e3-table">
              <thead>
                <tr>
                  {columns.map((col) => (
                    <th key={col}>{columnLabel(col)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.rows.map((row, idx) => {
                  const poId = String(row.po_id || "");
                  return (
                    <tr
                      key={`${poId}-${idx}`}
                      className={poId ? "cursor-pointer" : undefined}
                      onClick={() => { if (poId) router.push(poHref(poId)); }}
                    >
                      {columns.map((col) => (
                        <td
                          key={col}
                          className={[typeof row[col] === "number" ? "is-num" : "", ONE_LINE.has(col) ? "oj-nowrap" : ""].filter(Boolean).join(" ") || undefined}
                        >
                          {col === "order_no" && poId ? (
                            <Link href={poHref(poId)} className="e3-name" onClick={(e) => e.stopPropagation()}>
                              {everydayPo(row)}
                            </Link>
                          ) : col === "po_id" && poId ? (
                            <Link href={poHref(poId)} className="text-[var(--muted)]" onClick={(e) => e.stopPropagation()}>
                              {poId}
                            </Link>
                          ) : col === "next_step" ? (
                            <NextStepCell row={row} />
                          ) : col === "status" ? (
                            <Badge tone={statusTone(String(row.status || ""))}>{cellText(row.status)}</Badge>
                          ) : col === "fraud_risk" && row.fraud_risk === "Y" ? (
                            <Badge tone="danger">FRAUD-RISK</Badge>
                          ) : (
                            cellText(row[col])
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <PaginationBar page={list.page} pageSize={list.pageSize} total={list.total} onPageChange={setPage} />
        </>
      ) : null}
    </div>
  );
}
