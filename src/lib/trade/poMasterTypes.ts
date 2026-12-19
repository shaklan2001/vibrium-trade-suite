export const PO_MASTER_SHEETS = [
  "headers",
  "lines",
  "documents",
  "amendments",
  "payments",
  "commission",
  "discrepancies",
  "shipments",
  "review",
  "summary",
  "coverage",
  "questions",
] as const;

export type PoMasterSheet = (typeof PO_MASTER_SHEETS)[number];
export type PoMasterRow = Record<string, string | number | null>;
