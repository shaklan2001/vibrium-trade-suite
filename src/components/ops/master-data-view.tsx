"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/layout/app-shell";
import { Badge, Card, Input } from "@/components/ui/primitives";
import { Select } from "@/components/ui/select";
import { ListSkeleton } from "@/components/ui/loading-block";
import { PaginationBar } from "@/components/ui/pagination";
import { KpiTile } from "@/components/ops/command-center-ui";
import { useHashTab } from "@/lib/useHashTab";
import type { MasterDataRow, MasterDataSheet } from "@/lib/trade/masterDataTypes";

const TABS = [
  "products",
  "crosswalk",
  "parties",
  "vendors",
  "buyers",
  "traders",
  "vendorMap",
  "buyerMap",
  "prices",
  "lines",
  "review",
  "coverage",
  "unread",
  "questions",
] as const satisfies readonly MasterDataSheet[];

const TAB_LABEL: Record<(typeof TABS)[number], string> = {
  products: "Catalogue",
  crosswalk: "Codes",
  parties: "Parties",
  vendors: "Vendors",
  buyers: "Buyers",
  traders: "Traders",
  vendorMap: "Vendor map",
  buyerMap: "Buyer map",
  prices: "Prices",
  lines: "Lines",
  review: "Review queue",
  coverage: "Coverage",
  unread: "Unread",
  questions: "Open questions",
};

const COLUMNS: Record<(typeof TABS)[number], string[]> = {
  products: ["sku_id", "canonical_name", "colour", "size_as_written", "pack_type", "status", "business_line(s)", "number_of_docs", "confidence"],
  crosswalk: ["sku_id", "party_id", "party_type", "code_type", "party_item_code", "party_description_as_written", "example_doc_no", "confidence"],
  parties: ["party_id", "party_type", "legal_name", "country", "email_domains", "tax_ids", "confidence"],
  vendors: ["vendor_id", "party_id", "legal_name", "business_line", "country", "bank_last4", "bank_details_changed"],
  buyers: ["buyer_id", "party_id", "legal_name", "DBA_trade_names", "country", "email_domains"],
  traders: ["trader_id", "party_id", "legal_name", "country", "bank_last4", "bank_details_changed"],
  vendorMap: ["vendor_id", "sku_id", "vendor_item_code", "last_price", "currency", "Incoterm", "last_order_date"],
  buyerMap: ["buyer_id", "sku_id", "buyer_item_code", "upc", "last_price", "currency", "Incoterm", "last_order_date"],
  prices: ["sku_id", "party_id", "price_kind", "doc_type", "doc_no", "date", "unit_price", "currency", "Incoterm", "qty"],
  lines: ["sku_id", "doc_type", "doc_no", "item_code_as_written", "upc", "description_as_written", "quantity", "unit_price", "mapping_confidence"],
  review: ["review_id", "record_type", "candidates", "reason", "confidence", "recommended_action"],
  coverage: ["metric", "value", "notes"],
  unread: ["file_name", "ext", "reason", "opened", "source_email_id"],
  questions: ["question_id", "topic", "detail"],
};

interface ListPayload {
  sheet: MasterDataSheet;
  page: number;
  pageSize: number;
  total: number;
  rows: MasterDataRow[];
  coverage: MasterDataRow[];
  statuses: string[];
  partyTypes: string[];
}

function cellText(value: string | number | null | undefined): string {
  if (value == null || value === "") return "—";
  return String(value);
}

function coverageValue(rows: MasterDataRow[], metric: string): string {
  const hit = rows.find((row) => String(row.metric) === metric);
  return hit?.value == null ? "—" : String(hit.value);
}

function skuHref(skuId: string): string {
  return `/master-data/sku/${encodeURIComponent(skuId)}`;
}

function partyHref(partyId: string): string {
  return `/master-data/party/${encodeURIComponent(partyId)}`;
}

function statusTone(status: string): "neutral" | "success" | "warning" | "danger" | "info" {
  if (status === "active") return "success";
  if (status === "dormant") return "warning";
  if (status === "FRAUD-RISK") return "danger";
  return "neutral";
}

const ID_COLS = new Set(["sku_id", "party_id", "vendor_id", "buyer_id", "trader_id", "review_id"]);

export function MasterDataView() {
  const router = useRouter();
  const [tab, setTab] = useHashTab(TABS);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [partyType, setPartyType] = useState("");
  const [page, setPage] = useState(1);
  const [list, setList] = useState<ListPayload | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const loadSeq = useRef(0);

  const loadList = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setError("");
    const params = new URLSearchParams({
      sheet: tab,
      page: String(page),
      pageSize: "50",
    });
    if (query.trim()) params.set("q", query.trim());
    if (tab === "products" && status) params.set("status", status);
    if (tab === "parties" && partyType) params.set("partyType", partyType);
    try {
      const res = await fetch(`/api/master-data?${params}`, { cache: "no-store" });
      const body = await res.json();
      if (seq !== loadSeq.current) return;
      if (!res.ok) throw new Error(body?.error || "Could not load master data.");
      if ((body as ListPayload).sheet !== tab) return;
      setList(body as ListPayload);
    } catch (err) {
      if (seq !== loadSeq.current) return;
      setError(err instanceof Error ? err.message : "Could not load master data.");
      setList(null);
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [tab, page, query, status, partyType]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    setPage(1);
  }, [tab, query, status, partyType]);

  const coverage = list?.coverage;
  const columns = COLUMNS[tab];
  const showSearch = tab !== "coverage" && tab !== "questions";
  const sheetReady = Boolean(list && list.sheet === tab);

  const kpis = useMemo(() => {
    const rows = coverage || [];
    return [
      { label: "SKUs", value: coverageValue(rows, "sku_count") },
      { label: "Parties", value: coverageValue(rows, "party_count") },
      { label: "Lines mapped", value: `${coverageValue(rows, "pct_lines_mapped_high_confidence")}%` },
      { label: "In review", value: `${coverageValue(rows, "pct_lines_review_queue")}%` },
    ];
  }, [coverage]);

  function openRow(row: MasterDataRow) {
    const skuId = String(row.sku_id || "");
    const partyId = String(row.party_id || "");
    if (/^SKU-\d{4}$/.test(skuId)) router.push(skuHref(skuId));
    else if (/^PAR-\d{4}$/.test(partyId)) router.push(partyHref(partyId));
  }

  return (
    <div>
      <PageHeader
        title="Master Data"
        description="Deduplicated SNSPL catalogue and party masters from the mail corpus. Open a SKU or party to see codes, prices, and source documents."
      />

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {kpis.map((kpi) => (
          <KpiTile key={kpi.label} label={kpi.label} value={kpi.value} />
        ))}
      </div>

      <div className="deal-tabs mb-4" role="tablist" aria-label="Master data sections">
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

      {showSearch ? (
        <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <label className="min-w-[220px] flex-1">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search SKU, item code, UPC, party, PO…"
              aria-label="Search master data"
            />
          </label>
          {tab === "products" ? (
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
          ) : null}
          {tab === "parties" ? (
            <Select
              variant="chip"
              label="Type"
              value={partyType || "all"}
              onChange={(next) => setPartyType(next === "all" ? "" : next)}
              aria-label="Filter by party type"
              className="h-10"
              options={[
                { value: "all", label: "All types" },
                ...(list?.partyTypes || []).map((item) => ({ value: item, label: item })),
              ]}
            />
          ) : null}
        </div>
      ) : null}

      {error ? (
        <Card className="mb-4 p-4">
          <p className="text-sm text-[var(--critical)]">{error}</p>
        </Card>
      ) : null}

      {loading && !sheetReady ? <ListSkeleton rows={8} /> : null}

      {sheetReady && list ? (
        <>
          <div className="e3-table-wrap">
            <table className="e3-table">
              <thead>
                <tr>
                  {columns.map((col) => (
                    <th key={col}>{col.replaceAll("_", " ")}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.rows.map((row, idx) => {
                  const skuId = String(row.sku_id || "");
                  const partyId = String(row.party_id || "");
                  const clickable = /^SKU-\d{4}$/.test(skuId) || /^PAR-\d{4}$/.test(partyId);
                  return (
                    <tr
                      key={`${skuId}-${partyId}-${idx}`}
                      className={clickable ? "cursor-pointer" : undefined}
                      onClick={() => openRow(row)}
                    >
                      {columns.map((col) => (
                        <td
                          key={col}
                          className={[
                            typeof row[col] === "number" ? "is-num" : "",
                            ID_COLS.has(col) ? "whitespace-nowrap" : "",
                          ].filter(Boolean).join(" ") || undefined}
                        >
                          {col === "sku_id" && /^SKU-\d{4}$/.test(skuId) ? (
                            <Link href={skuHref(skuId)} className="e3-name" onClick={(e) => e.stopPropagation()}>
                              {skuId}
                            </Link>
                          ) : col === "party_id" && /^PAR-\d{4}$/.test(partyId) ? (
                            <Link href={partyHref(partyId)} className="e3-name" onClick={(e) => e.stopPropagation()}>
                              {partyId}
                            </Link>
                          ) : col === "canonical_name" && /^SKU-\d{4}$/.test(skuId) ? (
                            <Link href={skuHref(skuId)} className="e3-name" onClick={(e) => e.stopPropagation()}>
                              {cellText(row.canonical_name)}
                            </Link>
                          ) : col === "legal_name" && /^PAR-\d{4}$/.test(partyId) ? (
                            <Link href={partyHref(partyId)} className="e3-name" onClick={(e) => e.stopPropagation()}>
                              {cellText(row.legal_name)}
                            </Link>
                          ) : col === "status" || col === "bank_details_changed" ? (
                            <Badge tone={statusTone(String(row[col] || ""))}>{cellText(row[col])}</Badge>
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
