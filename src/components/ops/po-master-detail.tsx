"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/app-shell";
import { Badge, Card } from "@/components/ui/primitives";
import { ListSkeleton } from "@/components/ui/loading-block";
import { OpenableFileLink } from "@/components/ops/openable-file-link";
import { JourneyList, NextStepCard } from "@/components/ops/order-journey";
import { poJourney, poIssues, snsplOwnerName } from "@/lib/trade/poJourney";
import type { PoMasterRow } from "@/lib/trade/poMasterTypes";

interface DetailPayload {
  header: PoMasterRow[];
  lines: PoMasterRow[];
  documents: PoMasterRow[];
  amendments: PoMasterRow[];
  payments: PoMasterRow[];
  commission: PoMasterRow[];
  discrepancies: PoMasterRow[];
  shipments: PoMasterRow[];
  review: PoMasterRow[];
}

function cellText(value: string | number | null | undefined): string {
  if (value == null || value === "") return "—";
  return String(value);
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

export function PoMasterDetail({ poId }: { poId: string }) {
  const [detail, setDetail] = useState<DetailPayload | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError("");
      if (!/^PO-\d{4}$/.test(poId)) {
        setDetail(null);
        setError("PO id must look like PO-0001.");
        setLoading(false);
        return;
      }
      try {
        const res = await fetch(`/api/po-master?detail=1&poId=${encodeURIComponent(poId)}`, { cache: "no-store" });
        const body = await res.json();
        if (!res.ok) throw new Error(body?.error || "Could not open that PO.");
        if (!cancelled) setDetail(body as DetailPayload);
      } catch (err) {
        if (!cancelled) {
          setDetail(null);
          setError(err instanceof Error ? err.message : "Could not open that PO.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [poId]);

  const header = detail?.header[0];
  const journey = useMemo(() => (header ? poJourney(header, detail?.lines || []) : null), [header, detail?.lines]);
  const issues = useMemo(() => (header ? poIssues(header, detail?.discrepancies || []) : []), [header, detail?.discrepancies]);

  return (
    <div>
      <p className="mb-3">
        <Link href="/po-master" className="inline-flex items-center gap-1 text-sm text-[var(--muted)] hover:text-[var(--ink)]">
          <ChevronLeft className="h-4 w-4" aria-hidden />
          PO Master
        </Link>
      </p>
      {loading ? <ListSkeleton rows={8} /> : null}
      {error ? (
        <Card className="p-4">
          <p className="text-sm text-[var(--critical)]">{error}</p>
        </Card>
      ) : null}
      {header ? (
        <>
          <PageHeader
            title={`PO ${everydayPo(header)}`}
            description={`${String(header.po_id)} · ${cellText(header.po_no_as_written)} · ${cellText(header.business_line)} · ${cellText(header.principal)}`}
            actions={<Badge tone={statusTone(String(header.status || ""))}>{cellText(header.status)}</Badge>}
          />
          {journey ? (
            <div className="mb-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div>
                <NextStepCard journey={journey} person={snsplOwnerName(header.owner_at_snspl)} issues={issues} />
              </div>
              <JourneyList journey={journey} />
            </div>
          ) : null}
          <Card>
            <div className="grid gap-3 p-4 sm:grid-cols-3">
              <p className="text-sm">Buyer PO {cellText(header.buyer_po_no)} · Trader PO {cellText(header.trader_po_no)}</p>
              <p className="text-sm">Buyer {cellText(header.buyer_id)} · Vendor {cellText(header.vendor_id)} · Trader {cellText(header.trader_id)}</p>
              <p className="text-sm">Buyer value {cellText(header.buyer_side_value)} · Invoice {cellText(header.invoice_value)} · PO document {cellText(header.po_document)}</p>
            </div>
            <DetailBlock title="Lines / SKU map" rows={detail?.lines} empty="No lines mapped on this order." cols={["line_no", "sku_id", "item_code_as_written", "item_as_written", "qty_ordered", "buyer_unit_price", "mapping_confidence"]} />
            <DocumentBlock rows={detail?.documents} />
            <DetailBlock title="Payments" rows={detail?.payments} empty="No payment rows for this order." cols={["payment_id", "leg", "received_or_paid_amount", "proof_type", "allocation"]} />
            <DetailBlock title="Commission" rows={detail?.commission} empty="No commission sheet or invoice names this order." cols={["rate", "commission_amount", "invoiced", "received", "source_doc"]} />
            <DetailBlock title="Discrepancies" rows={detail?.discrepancies} empty="No qty, price, or short-ship discrepancy logged." cols={["type", "buyer_po_value", "pi_value", "factory_invoice_value", "resolved"]} />
            <DetailBlock title="Shipments" rows={detail?.shipments} empty="No booking or BL linked yet." cols={["booking_no", "bl_no", "container_no", "vessel"]} />
            <DetailBlock title="Amendments" rows={detail?.amendments} empty="No later PO revision recorded." cols={["version", "field_changed", "old_value", "new_value"]} />
            <DetailBlock title="Review / mapping" rows={detail?.review} empty="No review items for this order." cols={["record_type", "candidates", "reason", "confidence"]} />
          </Card>
        </>
      ) : null}
    </div>
  );
}

function DocumentBlock({ rows }: { rows: PoMasterRow[] | undefined }) {
  const list = rows || [];
  return (
    <div className="border-t border-[var(--line)] px-4 py-3">
      <h3 className="mb-2 text-sm font-semibold text-[var(--ink)]">Documents</h3>
      {list.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">No documents linked to this order.</p>
      ) : (
        <div className="e3-table-wrap">
          <table className="e3-table">
            <thead>
              <tr>
                <th>doc type</th>
                <th>file</th>
                <th>doc date</th>
                <th>open</th>
              </tr>
            </thead>
            <tbody>
              {list.map((row, idx) => {
                const name = String(row.file_name || row.doc_no || "Document");
                const href = row.open_href ? String(row.open_href) : "";
                return (
                  <tr key={`${name}-${idx}`}>
                    <td>{cellText(row.doc_type)}</td>
                    <td>
                      {href ? (
                        <OpenableFileLink name={name} url={href} />
                      ) : (
                        <span>{name}</span>
                      )}
                    </td>
                    <td>{cellText(row.doc_date)}</td>
                    <td>
                      {href ? (
                        <a href={href} target="_blank" rel="noreferrer" className="e3-name">
                          Open
                        </a>
                      ) : (
                        <span className="text-[var(--muted)]">File not linked</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function DetailBlock({
  title,
  rows,
  cols,
  empty,
}: {
  title: string;
  rows: PoMasterRow[] | undefined;
  cols: string[];
  empty: string;
}) {
  const list = rows || [];
  return (
    <div className="border-t border-[var(--line)] px-4 py-3">
      <h3 className="mb-2 text-sm font-semibold text-[var(--ink)]">{title}</h3>
      {list.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">{empty}</p>
      ) : (
        <div className="e3-table-wrap">
          <table className="e3-table">
            <thead>
              <tr>{cols.map((col) => <th key={col}>{col.replaceAll("_", " ")}</th>)}</tr>
            </thead>
            <tbody>
              {list.slice(0, 40).map((row, idx) => (
                <tr key={`${title}-${idx}`}>
                  {cols.map((col) => <td key={col}>{cellText(row[col])}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
