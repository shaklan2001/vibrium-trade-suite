/**
 * Where money went that is not a PO payment: every bank line that is not a deal payment is put
 * under one expense head (travel, salary, personal…), and optionally charged to a deal.
 * Lines the bank text already names (salary, loan EMI, tax, bank charges) get their head on upload;
 * the rest wait under "To tag" until someone picks one. Client-safe and pure.
 */
import type { BankLineKind } from "./bankStatement";

export const EXPENSE_HEADS = [
  "travel",
  "samples_courier",
  "freight_forwarder",
  "office_rent",
  "salary",
  "personal_director",
  "tax",
  "loan_emi",
  "bank_charges",
  "other",
] as const;

export type ExpenseHead = (typeof EXPENSE_HEADS)[number];

export const EXPENSE_HEAD_LABELS: Record<ExpenseHead, string> = {
  travel: "Travel",
  samples_courier: "Samples & courier",
  freight_forwarder: "Freight & forwarder",
  office_rent: "Office & rent",
  salary: "Salary",
  personal_director: "Personal / director",
  tax: "Tax",
  loan_emi: "Loan EMI",
  bank_charges: "Bank charges",
  other: "Other",
};

export function isExpenseHead(v: unknown): v is ExpenseHead {
  return typeof v === "string" && (EXPENSE_HEADS as readonly string[]).includes(v);
}

/** The head the bank's own wording settles; null when a person has to say (card spend, transfers…). */
export function headForKind(kind: BankLineKind | string): ExpenseHead | null {
  switch (kind) {
    case "payroll":
      return "salary";
    case "loan_emi":
      return "loan_emi";
    case "tax":
      return "tax";
    case "charges":
      return "bank_charges";
    default:
      return null;
  }
}

/** A line's expense tag. `auto`: set from the bank text on upload, not by a person. */
export type ExpenseTag = {
  head: ExpenseHead;
  dealId: string | null;
  dealCode: string | null;
  href: string | null;
  note: string | null;
  by: string;
  at: string;
  auto?: boolean;
};

type Taggable = { date: string; amountInr: number; currency?: string; expense?: ExpenseTag | null };

export type HeadTotal = { head: ExpenseHead; out: number; in: number; lines: number };

/**
 * Money out (and in) per head and currency, for lines dated on or after `since` (ISO day).
 * Debits are negative amountInr; `out` is reported as a positive number.
 */
export function totalsByHead(lines: Taggable[], since: string): Map<string, HeadTotal[]> {
  const byCcy = new Map<string, Map<ExpenseHead, HeadTotal>>();
  for (const l of lines) {
    if (!l.expense || l.date < since) continue;
    const ccy = l.currency || "INR";
    const heads = byCcy.get(ccy) ?? new Map<ExpenseHead, HeadTotal>();
    byCcy.set(ccy, heads);
    const t = heads.get(l.expense.head) ?? { head: l.expense.head, out: 0, in: 0, lines: 0 };
    if (l.amountInr < 0) t.out += -l.amountInr;
    else t.in += l.amountInr;
    t.lines += 1;
    heads.set(l.expense.head, t);
  }
  return new Map([...byCcy].map(([ccy, heads]) => [ccy, [...heads.values()].sort((a, b) => b.out - a.out || b.in - a.in)]));
}
