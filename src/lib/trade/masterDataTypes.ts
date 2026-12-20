export const MASTER_DATA_SHEETS = [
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
] as const;

export type MasterDataSheet = (typeof MASTER_DATA_SHEETS)[number];
export type MasterDataRow = Record<string, string | number | null>;
