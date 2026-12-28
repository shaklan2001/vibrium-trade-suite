/**
 * Read-only SNSPL PO master, loaded from the local workbook.
 * Server only. Bank fields in the workbook are already last-4.
 */
import { existsSync, readFileSync, statSync } from "fs";
import path from "path";
import * as XLSX from "xlsx";
import { PO_MASTER_SHEETS, type PoMasterRow, type PoMasterSheet } from "./poMasterTypes";
import { readTradeWorkbook } from "./workbookStore";
import { poJourney } from "./poJourney";

export { PO_MASTER_SHEETS, type PoMasterRow, type PoMasterSheet };

const SHEET_NAME: Record<PoMasterSheet, string> = {
  headers: "PO_HEADER",
  lines: "PO_LINES",
  documents: "PO_DOCUMENTS",
  amendments: "PO_AMENDMENTS",
  payments: "PO_PAYMENTS",
  commission: "AGENCY_COMMISSION",
  discrepancies: "DISCREPANCY_LOG",
  shipments: "SHIPMENT_LINK",
  review: "REVIEW_QUEUE",
  summary: "SUMMARY",
  coverage: "COVERAGE",
  questions: "OPEN_QUESTIONS",
};

const BOOKS = new Set(["agency", "trader", "hybrid", "unclear"]);
const PO_ID_RE = /^PO-\d{4}$/;
/** A buyer, factory or trader from the master data: its orders on the PO book. */
const PARTY_FILTERS = [
  { param: "buyer", field: "buyer_id", re: /^CUS-\d{4}$/, example: "CUS-0001" },
  { param: "vendor", field: "vendor_id", re: /^VEN-\d{4}$/, example: "VEN-0001" },
  { param: "trader", field: "trader_id", re: /^TRD-\d{4}$/, example: "TRD-0001" },
] as const;
const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 50;
const MAX_QUERY_LEN = 80;

export interface PoMasterQuery {
  sheet: PoMasterSheet;
  q: string;
  poId: string;
  book: string;
  status: string;
  /** Orders of one buyer, factory or trader (headers only). */
  party: { field: "buyer_id" | "vendor_id" | "trader_id"; id: string } | null;
  page: number;
  pageSize: number;
}

export interface PoMasterPage {
  sheet: PoMasterSheet;
  page: number;
  pageSize: number;
  total: number;
  rows: PoMasterRow[];
  coverage: PoMasterRow[];
  books: string[];
  statuses: string[];
  builtFrom: string;
  /** With a party filter: where its orders stand, across all of them (not just this page). */
  summary?: { orders: number; open: number; late: number; undated: number };
}

interface CachedBook {
  stamp: string;
  sheets: Record<PoMasterSheet, PoMasterRow[]>;
}

let cache: CachedBook | null = null;

const SHA256_RE = /^[a-f0-9]{64}$/;
let attachmentCache: { mtimeMs: number; byMailFile: Map<string, string>; byFile: Map<string, string[]> } | null = null;

function mailFileKey(emailId: string, fileName: string): string {
  return `${emailId}\t${fileName}`;
}

function loadAttachmentIndex() {
  const file = path.join(process.cwd(), "data/process-mining/messages.jsonl");
  if (!existsSync(file)) {
    return { mtimeMs: 0, byMailFile: new Map<string, string>(), byFile: new Map<string, string[]>() };
  }
  const mtimeMs = statSync(file).mtimeMs;
  if (attachmentCache && attachmentCache.mtimeMs === mtimeMs) return attachmentCache;
  const byMailFile = new Map<string, string>();
  const byFile = new Map<string, string[]>();
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let msg: { internet_message_id?: string; attachments_json?: unknown };
    try {
      msg = JSON.parse(line) as { internet_message_id?: string; attachments_json?: unknown };
    } catch {
      continue;
    }
    const emailId = msg.internet_message_id || "";
    const atts = Array.isArray(msg.attachments_json) ? msg.attachments_json : [];
    for (const raw of atts) {
      if (!raw || typeof raw !== "object") continue;
      const att = raw as { name?: string; sha256?: string; inline?: boolean };
      const name = (att.name || "").trim();
      const sha = (att.sha256 || "").toLowerCase();
      if (!name || !SHA256_RE.test(sha) || att.inline) continue;
      if (emailId) byMailFile.set(mailFileKey(emailId, name), sha);
      const list = byFile.get(name) || [];
      if (!list.includes(sha)) list.push(sha);
      byFile.set(name, list);
    }
  }
  attachmentCache = { mtimeMs, byMailFile, byFile };
  return attachmentCache;
}

function shaForDocument(emailId: string, fileName: string): string {
  if (!fileName) return "";
  const index = loadAttachmentIndex();
  const exact = emailId ? index.byMailFile.get(mailFileKey(emailId, fileName)) : "";
  if (exact) return exact;
  const hits = index.byFile.get(fileName) || [];
  return hits.length === 1 ? hits[0]! : "";
}

function enrichDocuments(rows: PoMasterRow[]): PoMasterRow[] {
  const byKey = new Map<string, PoMasterRow>();
  for (const row of rows) {
    const fileName = String(row.file_name || row.doc_no || "").trim();
    const emailId = String(row.email_id || "").trim();
    const sha = shaForDocument(emailId, fileName);
    const key = `${fileName}\t${String(row.doc_type || "")}`;
    const next: PoMasterRow = {
      ...row,
      sha256: sha || null,
      open_href: sha
        ? `/api/ingest-files?digest=${sha}&name=${encodeURIComponent(fileName)}`
        : null,
    };
    const prev = byKey.get(key);
    if (!prev || (!prev.open_href && next.open_href)) byKey.set(key, next);
  }
  return [...byKey.values()];
}

export function workbookPath(): string {
  const override = process.env.PO_MASTER_XLSX?.trim();
  return override || path.join(process.cwd(), "data/po-master/SNSPL_PO_MASTER.xlsx");
}

function cell(value: unknown): string | number | null {
  if (value == null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "boolean") return value ? "Y" : "N";
  return String(value);
}

function readSheet(wb: XLSX.WorkBook, name: string): PoMasterRow[] {
  const ws = wb.Sheets[name];
  if (!ws) return [];
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: null });
  return raw.map((row) => {
    const out: PoMasterRow = {};
    for (const [key, value] of Object.entries(row)) out[key] = cell(value);
    return out;
  });
}

export async function loadPoMasterBook(): Promise<CachedBook> {
  const file = workbookPath();
  let loaded: { buffer: Buffer; stamp: string };
  try {
    loaded = await readTradeWorkbook(file, "SNSPL_PO_MASTER.xlsx", Boolean(process.env.PO_MASTER_XLSX?.trim()));
  } catch (err) {
    if (err instanceof Error && err.message === "workbook is missing") {
      throw new Error("PO master workbook is missing.");
    }
    throw err;
  }
  if (cache && cache.stamp === loaded.stamp) return cache;
  const wb = XLSX.read(loaded.buffer, { type: "buffer", cellDates: false });
  const sheets = {} as Record<PoMasterSheet, PoMasterRow[]>;
  for (const sheet of PO_MASTER_SHEETS) {
    sheets[sheet] = readSheet(wb, SHEET_NAME[sheet]);
  }
  cache = { stamp: loaded.stamp, sheets };
  return cache;
}

function asInt(raw: string | null, fallback: number): number | null {
  if (raw == null || raw === "") return fallback;
  if (!/^\d+$/.test(raw)) return null;
  return Number(raw);
}

export function parsePoMasterQuery(params: URLSearchParams): PoMasterQuery | { error: string } {
  const sheetRaw = (params.get("sheet") || "headers").trim();
  if (!(PO_MASTER_SHEETS as readonly string[]).includes(sheetRaw)) {
    return { error: `Unknown sheet "${sheetRaw}".` };
  }
  const q = (params.get("q") || "").trim();
  if (q.length > MAX_QUERY_LEN) return { error: "Search text is too long." };
  const poId = (params.get("poId") || "").trim();
  if (poId && !PO_ID_RE.test(poId)) return { error: "poId must look like PO-0001." };
  const book = (params.get("book") || "").trim();
  if (book && !BOOKS.has(book)) return { error: "book must be agency, trader, hybrid, or unclear." };
  const status = (params.get("status") || "").trim();
  if (status.length > 40) return { error: "status is too long." };
  let party: PoMasterQuery["party"] = null;
  for (const f of PARTY_FILTERS) {
    const raw = (params.get(f.param) || "").trim();
    if (!raw) continue;
    if (!f.re.test(raw)) return { error: `${f.param} must look like ${f.example}.` };
    if (party) return { error: "Filter by one buyer, vendor or trader at a time." };
    party = { field: f.field, id: raw };
  }
  if (party && sheetRaw !== "headers") return { error: "buyer, vendor and trader filter the orders (headers) sheet only." };
  const page = asInt(params.get("page"), 1);
  const pageSize = asInt(params.get("pageSize"), DEFAULT_PAGE_SIZE);
  if (page == null || page < 1) return { error: "page must be a positive integer." };
  if (pageSize == null || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    return { error: `pageSize must be between 1 and ${MAX_PAGE_SIZE}.` };
  }
  return {
    sheet: sheetRaw as PoMasterSheet,
    q,
    poId,
    book,
    status,
    party,
    page,
    pageSize,
  };
}

function rowText(row: PoMasterRow): string {
  return Object.values(row)
    .filter((v) => v != null)
    .join(" ")
    .toLowerCase();
}

function matchesFilters(row: PoMasterRow, query: PoMasterQuery, header?: PoMasterRow): boolean {
  if (query.poId && String(row.po_id || "") !== query.poId) return false;
  if (query.party && String(row[query.party.field] || "") !== query.party.id) return false;
  const book = String(row.business_line || header?.business_line || "");
  const status = String(row.status || header?.status || "");
  if (query.book && book !== query.book) return false;
  if (query.status && status !== query.status) return false;
  if (query.q && !rowText(row).includes(query.q.toLowerCase()) && !(header && rowText(header).includes(query.q.toLowerCase()))) {
    return false;
  }
  return true;
}

export async function queryPoMaster(query: PoMasterQuery): Promise<PoMasterPage> {
  const book = await loadPoMasterBook();
  const headers = book.sheets.headers;
  const headerById = new Map(headers.map((row) => [String(row.po_id || ""), row]));
  const source = book.sheets[query.sheet];
  let filtered = source.filter((row) => matchesFilters(row, query, headerById.get(String(row.po_id || ""))));
  let summary: PoMasterPage["summary"];
  if (query.party) {
    // One party's orders: open ones first, the latest-running at the top.
    const now = Date.now();
    const ranked = filtered.map((row) => ({ row, j: poJourney(row, [], now) }));
    ranked.sort((a, b) => Number(a.j.closed) - Number(b.j.closed) || b.j.lateDays - a.j.lateDays);
    filtered = ranked.map((x) => x.row);
    summary = {
      orders: ranked.length,
      open: ranked.filter((x) => !x.j.closed).length,
      late: ranked.filter((x) => x.j.lateDays > 0).length,
      undated: ranked.filter((x) => !x.j.closed && x.j.undated).length,
    };
  }
  const start = (query.page - 1) * query.pageSize;
  const books = [...new Set(headers.map((row) => String(row.business_line || "")).filter(Boolean))].sort();
  const statuses = [...new Set(headers.map((row) => String(row.status || "")).filter(Boolean))].sort();
  return {
    sheet: query.sheet,
    page: query.page,
    pageSize: query.pageSize,
    total: filtered.length,
    rows: filtered.slice(start, start + query.pageSize),
    coverage: book.sheets.coverage,
    books,
    statuses,
    builtFrom: path.basename(workbookPath()),
    ...(summary ? { summary } : {}),
  };
}

export async function poMasterDetail(poId: string): Promise<Record<string, PoMasterRow[]> | { error: string }> {
  if (!PO_ID_RE.test(poId)) return { error: "poId must look like PO-0001." };
  const book = await loadPoMasterBook();
  const header = book.sheets.headers.find((row) => String(row.po_id) === poId);
  if (!header) return { error: "PO not found." };
  const pick = (sheet: PoMasterSheet) =>
    book.sheets[sheet].filter((row) => String(row.po_id || "") === poId);
  return {
    header: [header],
    lines: pick("lines"),
    documents: enrichDocuments(pick("documents")),
    amendments: pick("amendments"),
    payments: pick("payments"),
    commission: pick("commission"),
    discrepancies: pick("discrepancies"),
    shipments: pick("shipments"),
    review: pick("review"),
  };
}
