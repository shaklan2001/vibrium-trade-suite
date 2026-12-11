/**
 * Real commission, read from the commission files in the mail (no agent run, no guessing):
 *   - commission sheets: a row per PO with invoice value and commission
 *     (e.g. "Comisiones Swinder Noviembre.xlsx": PO NO | INVOICE VALUE | COMMISSION | Real Commision | comments)
 *   - our commission tax invoices to factories: "Comission Against Export 996111 <inv> DTD <date> <PO> <USD> <FX> <INR> <commission>"
 * Input is the text layer of the file (src/lib/mail/docText.ts). Client safe.
 */

export type CommissionKind = "sheet" | "invoice";

export type CommissionEntry = {
  /** PO number as written. */
  po: string;
  /** refKey(po): digits and letters only, for matching to orders. */
  poKey: string;
  kind: CommissionKind;
  /** Order value the commission is on, USD. */
  valueUsd: number;
  /** Commission, USD (invoices in INR are converted at the invoice's own rate). */
  commissionUsd: number;
  ratePct: number;
  /** Sheet: commission on what was actually received, when the sheet works it out. */
  realCommissionUsd?: number;
  /** Sheet: the payer's note on the row ("Ok real recived", "Does not yet have a receipt"). */
  status?: string;
  supplier?: string;
  /** Invoice: who the invoice is billed to (the factory paying the commission). */
  payer?: string;
  /** Invoice number (ours) or the shipment invoice on the sheet row. */
  docRef?: string;
  commissionInr?: number;
  fx?: number;
  file: string;
  sha256: string;
  threadId: string;
  sentAt: string | null;
};

export type ParsedRow = Omit<CommissionEntry, "file" | "sha256" | "threadId" | "sentAt">;

/** Same rule as orderFishbone.refKey: "PO # G 2625086" → "G2625086". */
export function poKeyOf(x?: string | null): string {
  return (x || "").toUpperCase().replace(/^(P\.?O\.?|P\.?I\.?)[\s#:.\-]*(NO\.?)?[\s#:.\-]*/, "").replace(/[^A-Z0-9]/g, "");
}

/** "$1,680.00" → 1680, "$-" → 0, "" → null. */
function num(cell: string | undefined): number | null {
  if (cell == null) return null;
  const s = cell.replace(/[$€₹\s]|USD|INR/gi, "");
  if (s === "-" || s === "–") return 0;
  const clean = s.replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(clean)) return null;
  return Number(clean);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function findCol(head: string[], re: RegExp, from = 0): number {
  for (let i = from; i < head.length; i++) if (re.test(head[i])) return i;
  return -1;
}

function lastCol(head: string[], re: RegExp): number {
  for (let i = head.length - 1; i >= 0; i--) if (re.test(head[i])) return i;
  return -1;
}

const PO_HEAD = /^(P\.?\s?O\.?\s*(NO\.?|#|NUMBER)?|PO)$/;
const VALUE_HEAD = /^(INVOICE VALUE|INV(OICE)?\.? AMOUNT|INVOICE AMOUNT|FOB VALUE|VALUE( USD)?|AMOUNT( USD)?)$/;
const COMM_HEAD = /^(COMM?IS+IONS?|COMISI[OÓ]N(ES)?|COMMISSION AMOUNT|COMMISSION USD)$/;
const REAL_COMM_HEAD = /^REAL COMM?I?S+IONS?$/;

/** Rows of a commission sheet ("## Sheet: …" sections, cells joined with " | "). */
export function parseCommissionSheet(text: string): ParsedRow[] {
  const out: ParsedRow[] = [];
  for (const section of text.split(/^## Sheet:.*$/m)) {
    let head: string[] | null = null;
    let col = { po: -1, value: -1, comm: -1, real: -1, status: -1, supplier: -1, inv: -1 };
    for (const line of section.split("\n")) {
      const cells = line.split(" | ").map((c) => c.trim());
      const upper = cells.map((c) => c.toUpperCase());
      if (!head) {
        const po = findCol(upper, PO_HEAD);
        const value = findCol(upper, VALUE_HEAD);
        const comm = findCol(upper, COMM_HEAD);
        if (po >= 0 && value >= 0 && comm >= 0) {
          head = upper;
          col = {
            po,
            value,
            comm,
            real: lastCol(upper, REAL_COMM_HEAD),
            status: findCol(upper, /^COMMENTS?$/),
            supplier: findCol(upper, /^(SUPPLIER|FACTORY|VENDOR|PROVEEDOR)$/),
            inv: findCol(upper, /^INV(OICE)?\.? NO/),
          };
        }
        continue;
      }
      const value = num(cells[col.value]);
      const comm = num(cells[col.comm]);
      const poCell = cells[col.po] || "";
      if (!value || value <= 0 || comm === null || comm < 0 || !/\d{3,}/.test(poCell)) continue;
      const rate = (comm / value) * 100;
      // A commission of more than 25% is a misread column, not a commission.
      if (rate > 25) continue;
      const real = col.real >= 0 ? num(cells[col.real]) : null;
      for (const po of poCell.split(/\s*[,+&/]\s*/).filter((p) => /\d{3,}/.test(p))) {
        const share = poCell.includes(",") || poCell.includes("+") ? 0 : 1; // several POs on a row: rate only
        out.push({
          po: po.trim(),
          poKey: poKeyOf(po),
          kind: "sheet",
          valueUsd: share ? round2(value) : 0,
          commissionUsd: share ? round2(comm) : 0,
          ratePct: Math.round(rate * 1000) / 1000,
          realCommissionUsd: share && real !== null ? round2(real) : undefined,
          status: col.status >= 0 ? cells[col.status] || undefined : undefined,
          supplier: col.supplier >= 0 ? cells[col.supplier] || undefined : undefined,
          docRef: col.inv >= 0 ? cells[col.inv] || undefined : undefined,
        });
      }
    }
  }
  return out;
}

const NUM_TOKEN = /^\d[\d,]*(\.\d+)?$/;

/** Lines of our commission tax invoice ("Comission Against Export …"). */
export function parseCommissionInvoice(text: string): ParsedRow[] {
  const out: ParsedRow[] = [];
  const invNo = /\b(SNSPL\/[A-Z]\/[\w/-]+)/i.exec(text)?.[1];
  const billed = /Billed to[^\n]*\n([^\n]+)/i.exec(text)?.[1] || "";
  const payer = /^(.*?\b(?:PVT\.?\s*LTD|LTD|LLP|LIMITED|INC|CO))\b/i.exec(billed.trim())?.[1] || billed.trim().slice(0, 60) || undefined;
  for (const line of text.split("\n")) {
    if (!/Com+i?s+ion\s+Against\s+Export/i.test(line)) continue;
    const tokens = line.trim().split(/\s+/);
    // Tail: <PO> <USD> <FX> <INR> <commission>
    if (tokens.length < 6) continue;
    const tail = tokens.slice(-4);
    if (!tail.every((t) => NUM_TOKEN.test(t))) continue;
    const [usd, fx, inr, comm] = tail.map((t) => Number(t.replace(/,/g, "")));
    const po = tokens[tokens.length - 5];
    if (!usd || !fx || !inr || !comm || !po) continue;
    const rate = (comm / inr) * 100;
    if (rate <= 0 || rate > 25) continue;
    out.push({
      po,
      poKey: poKeyOf(po),
      kind: "invoice",
      valueUsd: round2(usd),
      commissionUsd: round2(comm / fx),
      commissionInr: comm,
      fx,
      ratePct: Math.round(rate * 1000) / 1000,
      payer,
      docRef: invNo,
    });
  }
  return out;
}

/** A file's commission rows: sheets by their columns, PDFs by the invoice line. */
export function parseCommissionText(name: string, text: string): ParsedRow[] {
  if (/\.(xlsx?|xlsm|csv)$/i.test(name)) return parseCommissionSheet(text);
  return parseCommissionInvoice(text);
}
