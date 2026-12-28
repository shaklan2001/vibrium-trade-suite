"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/app-shell";
import { Badge, Card } from "@/components/ui/primitives";
import { ListSkeleton } from "@/components/ui/loading-block";
import type { MasterDataRow } from "@/lib/trade/masterDataTypes";
import type { PoMasterRow } from "@/lib/trade/poMasterTypes";
import { journeyDay } from "@/lib/trade/orderJourney";
import { poJourney } from "@/lib/trade/poJourney";

interface CapBlock {
  rows: MasterDataRow[];
  total: number;
}

interface SkuDetail {
  kind: "sku";
  product: MasterDataRow;
  crosswalk: CapBlock;
  prices: CapBlock;
  vendorMap: CapBlock;
  buyerMap: CapBlock;
  lines: CapBlock;
  review: CapBlock;
}

interface PartyDetail {
  kind: "party";
  party: MasterDataRow;
  vendor: MasterDataRow | null;
  buyer: MasterDataRow | null;
  trader: MasterDataRow | null;
  crosswalk: CapBlock;
  prices: CapBlock;
  vendorMap: CapBlock;
  buyerMap: CapBlock;
  review: CapBlock;
}

function cellText(value: string | number | null | undefined): string {
  if (value == null || value === "") return "—";
  return String(value);
}

function statusTone(status: string): "neutral" | "success" | "warning" | "danger" | "info" {
  if (status === "active") return "success";
  if (status === "dormant" || status === "FRAUD-RISK") return status === "FRAUD-RISK" ? "danger" : "warning";
  return "neutral";
}

export function MasterDataSkuDetail({ skuId }: { skuId: string }) {
  const [detail, setDetail] = useState<SkuDetail | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError("");
      if (!/^SKU-\d{4}$/.test(skuId)) {
        setDetail(null);
        setError("SKU id must look like SKU-0001.");
        setLoading(false);
        return;
      }
      try {
        const res = await fetch(`/api/master-data?detail=1&skuId=${encodeURIComponent(skuId)}`, { cache: "no-store" });
        const body = await res.json();
        if (!res.ok) throw new Error(body?.error || "Could not open that SKU.");
        if (!cancelled) setDetail(body as SkuDetail);
      } catch (err) {
        if (!cancelled) {
          setDetail(null);
          setError(err instanceof Error ? err.message : "Could not open that SKU.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [skuId]);

  const product = detail?.product;

  return (
    <div>
      <BackLink />
      {loading ? <ListSkeleton rows={8} /> : null}
      {error ? (
        <Card className="p-4">
          <p className="text-sm text-[var(--critical)]">{error}</p>
        </Card>
      ) : null}
      {product ? (
        <>
          <PageHeader
            title={cellText(product.canonical_name)}
            description={`${skuId} · ${cellText(product.colour)} · ${cellText(product.size_as_written)} · ${cellText(product["business_line(s)"])}`}
            actions={<Badge tone={statusTone(String(product.status || ""))}>{cellText(product.status)}</Badge>}
          />
          <Card>
            <div className="grid gap-3 p-4 sm:grid-cols-3">
              <p className="text-sm">Pack {cellText(product.pack_type)} · Capacity {cellText(product.capacity_as_written)}</p>
              <p className="text-sm">HS {cellText(product["HS code"])} · UoM {cellText(product.base_UoM)}</p>
              <p className="text-sm">Seen {cellText(product.first_seen)} to {cellText(product.last_seen)} · {cellText(product.number_of_docs)} docs</p>
              <p className="text-sm sm:col-span-3">As written: {cellText(product.description_as_written_examples)}</p>
            </div>
            <DetailBlock title="Codes" block={detail?.crosswalk} empty="No party codes recorded for this SKU." cols={["party_id", "code_type", "party_item_code", "party_description_as_written", "example_doc_no"]} />
            <DetailBlock title="Vendor map" block={detail?.vendorMap} empty="No vendor map row for this SKU." cols={["vendor_id", "vendor_item_code", "last_price", "currency", "Incoterm"]} />
            <DetailBlock title="Buyer map" block={detail?.buyerMap} empty="No buyer map row for this SKU." cols={["buyer_id", "buyer_item_code", "upc", "last_price", "currency"]} />
            <DetailBlock title="Price history" block={detail?.prices} empty="No priced document for this SKU." cols={["price_kind", "doc_no", "date", "unit_price", "currency", "Incoterm", "qty"]} />
            <DetailBlock title="Source lines" block={detail?.lines} empty="No extracted lines linked to this SKU." cols={["doc_type", "doc_no", "item_code_as_written", "description_as_written", "quantity", "unit_price"]} />
            <DetailBlock title="Review" block={detail?.review} empty="No review items name this SKU." cols={["review_id", "record_type", "reason", "confidence"]} />
          </Card>
        </>
      ) : null}
    </div>
  );
}

export function MasterDataPartyDetail({ partyId }: { partyId: string }) {
  const [detail, setDetail] = useState<PartyDetail | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError("");
      if (!/^PAR-\d{4}$/.test(partyId)) {
        setDetail(null);
        setError("Party id must look like PAR-0001.");
        setLoading(false);
        return;
      }
      try {
        const res = await fetch(`/api/master-data?detail=1&partyId=${encodeURIComponent(partyId)}`, { cache: "no-store" });
        const body = await res.json();
        if (!res.ok) throw new Error(body?.error || "Could not open that party.");
        if (!cancelled) setDetail(body as PartyDetail);
      } catch (err) {
        if (!cancelled) {
          setDetail(null);
          setError(err instanceof Error ? err.message : "Could not open that party.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [partyId]);

  const party = detail?.party;
  const roleId = detail?.vendor?.vendor_id || detail?.buyer?.buyer_id || detail?.trader?.trader_id;
  const bankFlag = detail?.vendor?.bank_details_changed || detail?.buyer?.bank_details_changed || detail?.trader?.bank_details_changed;
  const bankLast4 = detail?.vendor?.bank_last4 || detail?.buyer?.bank_last4 || detail?.trader?.bank_last4;

  return (
    <div>
      <BackLink />
      {loading ? <ListSkeleton rows={8} /> : null}
      {error ? (
        <Card className="p-4">
          <p className="text-sm text-[var(--critical)]">{error}</p>
        </Card>
      ) : null}
      {party ? (
        <>
          <PageHeader
            title={cellText(party.legal_name)}
            description={`${partyId} · ${cellText(party.party_type)} · ${cellText(roleId)} · ${cellText(party.country)}`}
            actions={flagged(bankFlag) ? <Badge tone={statusTone(String(bankFlag))}>{cellText(bankFlag)}</Badge> : null}
          />
          <Card>
            <div className="grid gap-3 p-4 sm:grid-cols-3">
              <p className="text-sm">Aliases {cellText(party.trade_names_aliases || party.names_as_written)}</p>
              <p className="text-sm">Domains {cellText(party.email_domains)}</p>
              <p className="text-sm">Tax {cellText(party.tax_ids)} · Bank last 4 {cellText(bankLast4)}</p>
              <p className="text-sm sm:col-span-3">Address {cellText(party.city_address)}</p>
            </div>
            <PoBookBlock
              filter={
                detail?.buyer?.buyer_id
                  ? { param: "buyer", id: String(detail.buyer.buyer_id) }
                  : detail?.vendor?.vendor_id
                    ? { param: "vendor", id: String(detail.vendor.vendor_id) }
                    : detail?.trader?.trader_id
                      ? { param: "trader", id: String(detail.trader.trader_id) }
                      : null
              }
            />
            <DetailBlock title="Codes" block={detail?.crosswalk} empty="No catalogue codes linked to this party." cols={["sku_id", "code_type", "party_item_code", "party_description_as_written"]} />
            <DetailBlock title="Vendor products" block={detail?.vendorMap} empty="No vendor product map for this party." cols={["sku_id", "vendor_item_code", "last_price", "currency", "last_order_date"]} />
            <DetailBlock title="Buyer products" block={detail?.buyerMap} empty="No buyer product map for this party." cols={["sku_id", "buyer_item_code", "upc", "last_price", "currency"]} />
            <DetailBlock title="Price history" block={detail?.prices} empty="No priced rows for this party." cols={["sku_id", "price_kind", "doc_no", "date", "unit_price", "currency"]} />
            <DetailBlock title="Review" block={detail?.review} empty="No review items name this party." cols={["review_id", "record_type", "reason", "confidence"]} />
          </Card>
        </>
      ) : null}
    </div>
  );
}

/** The workbook's bank-change flag (e.g. FRAUD-RISK); "no" means nothing to flag, so no badge. */
function flagged(flag: MasterDataRow[string] | undefined): boolean {
  const v = String(flag ?? "").trim().toLowerCase();
  return Boolean(v) && !["no", "n", "false", "0", "-", "—"].includes(v);
}

interface PoBookPayload {
  total: number;
  rows: PoMasterRow[];
  summary?: { orders: number; open: number; late: number; undated: number };
}

/**
 * This buyer's, factory's or trader's orders on the PO book: how many are open, how many
 * run late, and each order's next step. Open orders first, the latest at the top.
 */
function PoBookBlock({ filter }: { filter: { param: "buyer" | "vendor" | "trader"; id: string } | null }) {
  const [book, setBook] = useState<PoBookPayload | null>(null);
  const [error, setError] = useState("");
  const param = filter?.param;
  const id = filter?.id;

  useEffect(() => {
    if (!param || !id) return;
    let cancelled = false;
    const params = new URLSearchParams({ sheet: "headers", pageSize: "100", [param]: id });
    fetch(`/api/po-master?${params}`, { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body?.error || "Could not load this party's orders.");
        if (!cancelled) setBook(body as PoBookPayload);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load this party's orders.");
      });
    return () => {
      cancelled = true;
    };
  }, [param, id]);

  if (!param) return null;
  const s = book?.summary;
  const rows = book?.rows || [];
  return (
    <div className="border-t border-[var(--line)] py-3">
      <h3 className="mb-1 px-4 text-sm font-semibold text-[var(--ink)]">
        Orders on the PO book
        {book && book.total > rows.length ? ` · showing ${rows.length} of ${book.total}` : ""}
      </h3>
      {error ? <p className="px-4 text-sm text-[var(--critical)]">{error}</p> : null}
      {!book && !error ? <p className="px-4 text-sm text-[var(--muted)]">Loading orders…</p> : null}
      {book && !rows.length ? <p className="px-4 text-sm text-[var(--muted)]">No orders on the PO book name this party.</p> : null}
      {s && rows.length ? (
        <>
          <div className="oj-book-kpis">
            <div>
              <span>Orders</span>
              <b>{s.orders.toLocaleString()}</b>
            </div>
            <div>
              <span>Open</span>
              <b>{s.open.toLocaleString()}</b>
            </div>
            <div className={s.late ? "oj-red" : undefined}>
              <span>Running late</span>
              <b>{s.late.toLocaleString()}</b>
            </div>
            <div>
              <span>Open, no PO date</span>
              <b>{s.undated.toLocaleString()}</b>
            </div>
          </div>
          <div className="mx-4 e3-table-wrap oj-scroll">
            <table className="e3-table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>PO date</th>
                  <th>Status</th>
                  <th>Next step</th>
                  <th>Who does it</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const poId = String(row.po_id || "");
                  const j = poJourney(row);
                  const c = j.current;
                  return (
                    <tr key={poId}>
                      <td className="whitespace-nowrap">
                        <Link href={`/po-master/${encodeURIComponent(poId)}`} className="e3-name">
                          {String(row.buyer_po_no || row.trader_po_no || poId)}
                        </Link>
                      </td>
                      <td className="whitespace-nowrap">{row.po_date ? journeyDay(String(row.po_date)) : "—"}</td>
                      <td className="whitespace-nowrap">{cellText(row.status)}</td>
                      <td>
                        {c ? (
                          <span className="oj-next-cell">
                            <span>{c.def.now}</span>
                            <small className={c.lateDays ? "oj-red" : undefined}>
                              {c.def.label}
                              {c.expected ? (c.lateDays ? ` · late ${c.lateDays} d` : ` · due ${journeyDay(c.expected)}`) : ""}
                            </small>
                          </span>
                        ) : (
                          <span className="text-[var(--muted)]">Closed</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap">{c ? c.def.owner : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
}

function BackLink() {
  return (
    <p className="mb-3">
      <Link href="/master-data" className="inline-flex items-center gap-1 text-sm text-[var(--muted)] hover:text-[var(--ink)]">
        <ChevronLeft className="h-4 w-4" aria-hidden />
        Master Data
      </Link>
    </p>
  );
}

function DetailBlock({
  title,
  block,
  cols,
  empty,
}: {
  title: string;
  block: CapBlock | undefined;
  cols: string[];
  empty: string;
}) {
  const list = block?.rows || [];
  const total = block?.total || 0;
  return (
    <div className="border-t border-[var(--line)] px-4 py-3">
      <h3 className="mb-2 text-sm font-semibold text-[var(--ink)]">
        {title}
        {total > list.length ? ` · showing ${list.length} of ${total}` : ""}
      </h3>
      {list.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">{empty}</p>
      ) : (
        <div className="e3-table-wrap">
          <table className="e3-table">
            <thead>
              <tr>{cols.map((col) => <th key={col}>{col.replaceAll("_", " ")}</th>)}</tr>
            </thead>
            <tbody>
              {list.map((row, idx) => (
                <tr key={`${title}-${idx}`}>
                  {cols.map((col) => (
                    <td key={col} className={col === "sku_id" || col === "party_id" ? "whitespace-nowrap" : undefined}>
                      {col === "sku_id" && /^SKU-\d{4}$/.test(String(row.sku_id || "")) ? (
                        <Link href={`/master-data/sku/${encodeURIComponent(String(row.sku_id))}`} className="e3-name">
                          {String(row.sku_id)}
                        </Link>
                      ) : col === "party_id" && /^PAR-\d{4}$/.test(String(row.party_id || "")) ? (
                        <Link href={`/master-data/party/${encodeURIComponent(String(row.party_id))}`} className="e3-name">
                          {String(row.party_id)}
                        </Link>
                      ) : (
                        cellText(row[col])
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
