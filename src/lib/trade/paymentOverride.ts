/**
 * A person's correction of which PO a payment belongs to: move it to another PO, or say it is not a
 * payment for any deal. Stored per payment (mail_records kind "payment_override", id = payment entry
 * id) and applied to the entries before the ledger is built, so every page follows it.
 * Client-safe and pure.
 */
import type { PaymentEntry } from "@/lib/mail/payments";

export type PaymentMatchOverride = {
  /** The PO the whole payment belongs to; null with notPayment. */
  po: string | null;
  notPayment: boolean;
  by: string;
  at: string;
  note: string | null;
  /** The POs the Payment Reader had read (shown as "was"). */
  wasPos: string[];
};

/** The entry as the ledger should see it. */
export function applyPaymentOverride(e: PaymentEntry, ov: PaymentMatchOverride | null | undefined): PaymentEntry {
  if (!ov || (!ov.po && !ov.notPayment)) return e;
  if (ov.notPayment) return { ...e, kind: "other", matchedBy: ov };
  return { ...e, allocations: [{ po: ov.po, invoice: null, amount: e.amount }], matchedBy: ov };
}
