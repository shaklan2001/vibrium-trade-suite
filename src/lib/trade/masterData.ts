/**
 * Read-only SNSPL catalogue and party masters, loaded from the local workbook.
 * Server only. Bank fields in the workbook are already last-4.
 */
import path from "path";
import * as XLSX from "xlsx";
import { MASTER_DATA_SHEETS, type MasterDataRow, type MasterDataSheet } from "./masterDataTypes";
import { readTradeWorkbook } from "./workbookStore";

export { MASTER_DATA_SHEETS, type MasterDataRow, type MasterDataSheet };

const SHEET_NAME: Record<MasterDataSheet, string> = {
  products: "PRODUCT_MASTER",
  crosswalk: "CATALOGUE_CROSSWALK",
  parties: "PARTY_MASTER",
  vendors: "VENDOR_MASTER",
  buyers: "BUYER_MASTER",
  traders: "TRADER_MASTER",
  vendorMap: "VENDOR_PRODUCT_MAP",
  buyerMap: "BUYER_PRODUCT_MAP",
  prices: "PRICE_HISTORY",
  lines: "LINE_EXTRACT",
  review: "REVIEW_QUEUE",
  coverage: "COVERAGE",
  unread: "UNREAD_DOCUMENTS",
  questions: "OPEN_QUESTIONS",
};

const DATA_ROOT = path.resolve(process.cwd(), "data/master-data");
const DEFAULT_FILE = path.join(DATA_ROOT, "SNSPL_MASTER_DATA.xlsx");
const SKU_RE = /^SKU-\d{4}$/;
const PARTY_RE = /^PAR-\d{4}$/;
const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 50;
const MAX_QUERY_LEN = 80;
const DETAIL_CAP = 80;
const PARTY_TYPES = new Set(["buyer", "vendor", "trader", "buying_house", "ship_to", "service", "other"]);
const STATUSES = new Set(["active", "dormant"]);

export interface MasterDataQuery {
  sheet: MasterDataSheet;
  q: string;
  status: string;
  partyType: string;
  page: number;
  pageSize: number;
}

export interface MasterDataPage {
  sheet: MasterDataSheet;
  page: number;
  pageSize: number;
  total: number;
  rows: MasterDataRow[];
  coverage: MasterDataRow[];
  statuses: string[];
  partyTypes: string[];
  builtFrom: string;
}

interface CachedBook {
  stamp: string;
  sheets: Record<MasterDataSheet, MasterDataRow[]>;
}

let cache: CachedBook | null = null;

export function workbookPath(): string {
  const override = process.env.MASTER_DATA_XLSX?.trim();
  const resolved = path.resolve(override || DEFAULT_FILE);
  if (!override && resolved !== DEFAULT_FILE) {
    throw new Error("Master data workbook path is not allowed.");
  }
  if (override && !resolved.toLowerCase().endsWith(".xlsx")) {
    throw new Error("Master data workbook path is not allowed.");
  }
  return resolved;
}

function cell(value: unknown): string | number | null {
  if (value == null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "boolean") return value ? "Y" : "N";
  return String(value);
}

function readSheet(wb: XLSX.WorkBook, name: string): MasterDataRow[] {
  const ws = wb.Sheets[name];
  if (!ws) return [];
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: null });
  return raw.map((row) => {
    const out: MasterDataRow = {};
    for (const [key, value] of Object.entries(row)) out[key] = cell(value);
    return out;
  });
}

export async function loadMasterDataBook(): Promise<CachedBook> {
  const file = workbookPath();
  let loaded: { buffer: Buffer; stamp: string };
  try {
    loaded = await readTradeWorkbook(file, "SNSPL_MASTER_DATA.xlsx", Boolean(process.env.MASTER_DATA_XLSX?.trim()));
  } catch (err) {
    if (err instanceof Error && err.message === "workbook is missing") {
      throw new Error("Master data workbook is missing.");
    }
    throw err;
  }
  if (cache && cache.stamp === loaded.stamp) return cache;
  const wb = XLSX.read(loaded.buffer, { type: "buffer", cellDates: false });
  const sheets = {} as Record<MasterDataSheet, MasterDataRow[]>;
  for (const sheet of MASTER_DATA_SHEETS) {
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

export function parseMasterDataQuery(params: URLSearchParams): MasterDataQuery | { error: string } {
  const sheetRaw = (params.get("sheet") || "products").trim();
  if (!(MASTER_DATA_SHEETS as readonly string[]).includes(sheetRaw)) {
    return { error: `Unknown sheet "${sheetRaw}".` };
  }
  const q = (params.get("q") || "").trim();
  if (q.length > MAX_QUERY_LEN) return { error: "Search text is too long." };
  const status = (params.get("status") || "").trim();
  if (status && !STATUSES.has(status)) return { error: "status must be active or dormant." };
  const partyType = (params.get("partyType") || "").trim();
  if (partyType && !PARTY_TYPES.has(partyType)) {
    return { error: "partyType must be buyer, vendor, trader, buying_house, ship_to, service, or other." };
  }
  const page = asInt(params.get("page"), 1);
  const pageSize = asInt(params.get("pageSize"), DEFAULT_PAGE_SIZE);
  if (page == null || page < 1) return { error: "page must be a positive integer." };
  if (pageSize == null || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    return { error: `pageSize must be between 1 and ${MAX_PAGE_SIZE}.` };
  }
  return { sheet: sheetRaw as MasterDataSheet, q, status, partyType, page, pageSize };
}

function rowText(row: MasterDataRow): string {
  return Object.values(row)
    .filter((v) => v != null)
    .join(" ")
    .toLowerCase();
}

function matchesFilters(row: MasterDataRow, query: MasterDataQuery): boolean {
  if (query.status && String(row.status || "") !== query.status) return false;
  if (query.partyType && String(row.party_type || "") !== query.partyType) return false;
  if (query.q && !rowText(row).includes(query.q.toLowerCase())) return false;
  return true;
}

export async function queryMasterData(query: MasterDataQuery): Promise<MasterDataPage> {
  const book = await loadMasterDataBook();
  const source = book.sheets[query.sheet];
  const filtered = source.filter((row) => matchesFilters(row, query));
  const start = (query.page - 1) * query.pageSize;
  const statuses = [...new Set(book.sheets.products.map((row) => String(row.status || "")).filter(Boolean))].sort();
  const partyTypes = [...new Set(book.sheets.parties.map((row) => String(row.party_type || "")).filter(Boolean))].sort();
  return {
    sheet: query.sheet,
    page: query.page,
    pageSize: query.pageSize,
    total: filtered.length,
    rows: filtered.slice(start, start + query.pageSize),
    coverage: book.sheets.coverage,
    statuses,
    partyTypes,
    builtFrom: path.basename(workbookPath()),
  };
}

function cap(rows: MasterDataRow[]): { rows: MasterDataRow[]; total: number } {
  return { rows: rows.slice(0, DETAIL_CAP), total: rows.length };
}

function mentions(row: MasterDataRow, id: string): boolean {
  return rowText(row).includes(id.toLowerCase());
}

export async function masterDataSkuDetail(skuId: string): Promise<Record<string, unknown> | { error: string }> {
  if (!SKU_RE.test(skuId)) return { error: "skuId must look like SKU-0001." };
  const book = await loadMasterDataBook();
  const product = book.sheets.products.find((row) => String(row.sku_id) === skuId);
  if (!product) return { error: "SKU not found." };
  const lines = book.sheets.lines.filter((row) => String(row.sku_id || "") === skuId);
  return {
    kind: "sku",
    product,
    crosswalk: cap(book.sheets.crosswalk.filter((row) => String(row.sku_id || "") === skuId)),
    prices: cap(book.sheets.prices.filter((row) => String(row.sku_id || "") === skuId)),
    vendorMap: cap(book.sheets.vendorMap.filter((row) => String(row.sku_id || "") === skuId)),
    buyerMap: cap(book.sheets.buyerMap.filter((row) => String(row.sku_id || "") === skuId)),
    lines: cap(lines),
    review: cap(book.sheets.review.filter((row) => mentions(row, skuId))),
  };
}

export async function masterDataPartyDetail(partyId: string): Promise<Record<string, unknown> | { error: string }> {
  if (!PARTY_RE.test(partyId)) return { error: "partyId must look like PAR-0001." };
  const book = await loadMasterDataBook();
  const party = book.sheets.parties.find((row) => String(row.party_id) === partyId);
  if (!party) return { error: "Party not found." };
  const vendor = book.sheets.vendors.find((row) => String(row.party_id) === partyId) || null;
  const buyer = book.sheets.buyers.find((row) => String(row.party_id) === partyId) || null;
  const trader = book.sheets.traders.find((row) => String(row.party_id) === partyId) || null;
  const vendorId = vendor ? String(vendor.vendor_id || "") : "";
  const buyerId = buyer ? String(buyer.buyer_id || "") : "";
  return {
    kind: "party",
    party,
    vendor,
    buyer,
    trader,
    crosswalk: cap(book.sheets.crosswalk.filter((row) => String(row.party_id || "") === partyId)),
    prices: cap(book.sheets.prices.filter((row) => String(row.party_id || "") === partyId)),
    vendorMap: cap(vendorId ? book.sheets.vendorMap.filter((row) => String(row.vendor_id || "") === vendorId) : []),
    buyerMap: cap(buyerId ? book.sheets.buyerMap.filter((row) => String(row.buyer_id || "") === buyerId) : []),
    review: cap(book.sheets.review.filter((row) => mentions(row, partyId))),
  };
}
