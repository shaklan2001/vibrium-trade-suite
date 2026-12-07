/**
 * Team early warnings from the hydrated mailbox book.
 * Day windows use the Asia/Kolkata calendar. One deal can emit several rows.
 */
import { latestMailHref, mailHref } from "@/lib/mail/mailLink";
import { SIGNAL_GRACE_DAYS, SIGNAL_STALE_DAYS, signalAgeDays, type MailSignalKind } from "@/lib/mail/mailSignals";
import type { Deal } from "@/types/trade";
import { checkPo } from "./poCheck";

export type EarlyWarningKind = "po_risk" | "delivery_risk" | "action_needed" | MailSignalKind;

export interface EarlyWarning {
  id: string;
  dealId: string | null;
  dealCode: string;
  kind: EarlyWarningKind;
  severity: "critical" | "warning";
  title: string;
  reason: string;
  href: string;
  /** The deal's newest email in the inbox (null for book-level rows). */
  mailHref: string | null;
  sortBand: number;
  sortKey: string;
  /**
   * The day this needs doing (Asia/Kolkata, YYYY-MM-DD). Overdue and "act now" rows carry today;
   * upcoming ones (payment due, cut-off, docs before sailing) carry their own date.
   */
  dueDay: string;
}

/** When a warning needs action: today (incl. overdue), the next 7 days, or later this month. */
export type WarningWindow = "today" | "week" | "month";

export const WARNING_WINDOWS: { id: WarningWindow; label: string; hint: string }[] = [
  { id: "today", label: "Today", hint: "Overdue or due today" },
  { id: "week", label: "Next 7 days", hint: "Due in the coming week" },
  { id: "month", label: "This month", hint: "Due later this month" },
];

const TITLE: Record<EarlyWarningKind, string> = {
  po_risk: "PO at risk",
  delivery_risk: "Delivery at risk",
  action_needed: "Action needed",
  reply_owed: "Reply owed",
  waiting_on_them: "No reply from them",
  approval_pending: "Approval pending",
  issue_open: "Open issue",
  payment_unconfirmed: "Payment not confirmed",
};

const SIGNAL_REASON: Record<MailSignalKind, (party: string, days: number) => string> = {
  reply_owed: (p, d) => `${p} is waiting on our reply · ${d} days`,
  waiting_on_them: (p, d) => `No reply from ${p} · ${d} days`,
  approval_pending: (p, d) => `Approval asked, not given · ${d} days (${p})`,
  issue_open: (p, d) => `Problem raised by ${p}, not resolved · ${d} days`,
  payment_unconfirmed: (p, d) => `Payment not confirmed · ${d} days (${p})`,
};

/** Open items from the deal's emails, once past their grace period; each links to the mail that opened it. */
function signalRows(deal: Deal, today: string): EarlyWarning[] {
  const out: EarlyWarning[] = [];
  for (const s of deal.mailSignals || []) {
    const days = signalAgeDays(s, today);
    const grace = SIGNAL_GRACE_DAYS[s.kind];
    if (days < grace || days > SIGNAL_STALE_DAYS) continue;
    const critical = days >= grace * 2 || s.kind === "issue_open";
    out.push({
      id: `${deal.id}-${s.kind}-${s.messageId.slice(-24)}`,
      dealId: deal.id,
      dealCode: deal.code,
      kind: s.kind,
      severity: critical ? "critical" : "warning",
      title: TITLE[s.kind],
      reason: `${SIGNAL_REASON[s.kind](s.party, days)} — “${s.quote}”`,
      href: `/deals/${deal.id}`,
      mailHref: deal.mailboxSourceId ? mailHref(deal, s.messageId) : null,
      sortBand: critical ? 2 : 4,
      sortKey: s.since,
      dueDay: today,
    });
  }
  return out;
}

function kolkataDay(ms: number) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}

function asDay(stamp: string | undefined) {
  if (!stamp) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(stamp)) return stamp;
  const ms = Date.parse(stamp);
  if (Number.isNaN(ms)) return null;
  return kolkataDay(ms);
}

function addDays(iso: string, n: number) {
  const t = Date.parse(`${iso}T00:00:00Z`) + n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

function dayDelta(iso: string | null, today: string) {
  if (!iso) return null;
  const a = Date.parse(`${iso}T00:00:00Z`);
  const b = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((a - b) / 86400000);
}

function latestMail(deal: Deal) {
  const stamps = [
    ...deal.sources.map((s) => asDay(s.receivedAt)),
    ...deal.timeline.map((t) => asDay(t.at)),
  ].filter((d): d is string => Boolean(d));
  return stamps.sort().at(-1) ?? null;
}

function hasOrderAmount(deal: Deal) {
  return (deal.po?.totalAmount || 0) > 0 || (deal.pi?.totalAmount || 0) > 0;
}

function row(
  deal: Deal | null,
  kind: EarlyWarningKind,
  reason: string,
  sortBand: number,
  sortKey: string,
  suffix: string,
  dueDay: string,
): EarlyWarning {
  const id = deal ? `${deal.id}-${suffix}` : "book-failed-extracts";
  return {
    id,
    dealId: deal?.id ?? null,
    dealCode: deal?.code ?? "",
    kind,
    severity: kind === "action_needed" ? "warning" : "critical",
    title: TITLE[kind],
    reason,
    href: deal ? `/deals/${deal.id}` : "/mailbox",
    mailHref: deal?.mailboxSourceId && deal.liveMail ? latestMailHref(deal) : null,
    sortBand,
    sortKey,
    dueDay,
  };
}

/** Last day ahead that warnings look at: the month end, but never less than a week (so "Next 7 days" works at month end). */
function horizonDays(today: string) {
  const [y, m] = today.split("-").map(Number);
  const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return Math.max(7, dayDelta(monthEnd, today) ?? 7);
}

/** A row's due day, never before today: anything already past is due now. */
function dueOn(day: string | null, today: string) {
  return day && day > today ? day : today;
}

function paymentRow(deal: Deal, today: string): EarlyWarning | null {
  if (!hasOrderAmount(deal) || deal.payment?.status === "paid") return null;
  const due = asDay(deal.payment?.dueDate);
  const dueDelta = dayDelta(due, today);
  const buyerCheckpoint =
    deal.paymentSchedule?.checkpoints.some((c) => {
      if (c.side !== "buyer" || c.status !== "overdue") return false;
      const checkpointDue = asDay(c.dueDate);
      return Boolean(due && checkpointDue === due);
    }) ?? false;
  if (deal.payment?.status === "overdue" || buyerCheckpoint) {
    const band = dueDelta != null && dueDelta >= -30 && dueDelta <= 0 ? 1 : 3;
    return row(deal, "po_risk", "Payment overdue", band, due || "payment", "payment", today);
  }
  if (dueDelta != null && dueDelta >= 0 && dueDelta <= horizonDays(today)) {
    return row(deal, "action_needed", `Payment due ${due}`, 4, due || "due", "due", dueOn(due, today));
  }
  return null;
}

/**
 * Installments from the payment terms falling due in the coming weeks (buyer to collect, factory to pay),
 * so "Next 7 days" / "This month" show what is coming, not only what is late. One row per side: the nearest.
 * Skips the date the payment clock already warns about.
 */
function installmentRows(deal: Deal, today: string): EarlyWarning[] {
  if (deal.payment?.status === "paid") return [];
  const clockDue = asDay(deal.payment?.dueDate);
  const horizon = horizonDays(today);
  const out: EarlyWarning[] = [];
  for (const side of ["buyer", "factory"] as const) {
    const next = (deal.paymentSchedule?.checkpoints || [])
      .filter((c) => c.side === side && (c.status === "upcoming" || c.status === "due") && (c.amountUsd || 0) > 0)
      .map((c) => ({ c, due: asDay(c.dueDate) }))
      .filter((x): x is { c: typeof x.c; due: string } => {
        const delta = dayDelta(x.due, today);
        return x.due != null && x.due !== clockDue && delta != null && delta >= 0 && delta <= horizon;
      })
      .sort((a, b) => a.due.localeCompare(b.due))[0];
    if (!next) continue;
    const amt = Math.round(next.c.amountUsd).toLocaleString("en-US");
    const reason = side === "buyer" ? `Buyer installment due ${next.due} (USD ${amt})` : `Factory payment due ${next.due} (USD ${amt})`;
    out.push(row(deal, "action_needed", reason, 4, next.due, `inst-${side}`, next.due));
  }
  return out;
}

/** Cargo arriving within the horizon while the buyer has not paid: the docs / release decision is coming. */
function arrivalRow(deal: Deal, today: string): EarlyWarning | null {
  const eta = asDay(deal.booking?.eta);
  const delta = dayDelta(eta, today);
  if (!eta || delta == null || delta < 1 || delta > horizonDays(today)) return null;
  const status = deal.payment?.status;
  if (!deal.payment || status === "paid" || status === "not_started" || status === "overdue") return null;
  return row(deal, "action_needed", `Arrives ${eta}, buyer payment still open`, 4, eta, "arrival", eta);
}

function shipmentReleased(deal: Deal): boolean {
  if (deal.docsPack?.complete) return true;
  const blob = [
    ...deal.documents.map((d) => d.name),
    ...deal.sources.map((s) => `${s.subject || ""} ${s.body}`),
  ]
    .join("\n")
    .slice(0, 8000);
  return /\b(?:surrender(?:ed)? (?:hbl|bl|letter)|telex release)\b/i.test(blob);
}

function deliveryRow(deal: Deal, today: string): EarlyWarning | null {
  const eta = asDay(deal.booking?.eta);
  const etd = asDay(deal.booking?.etd);
  const etaDelta = dayDelta(eta, today);
  const etdDelta = dayDelta(etd, today);
  const unpaid = Boolean(deal.payment) && deal.payment?.status !== "paid";
  if (etaDelta != null && etaDelta >= -21 && etaDelta <= -1 && unpaid) {
    return row(
      deal,
      "delivery_risk",
      "ETA passed, delivery not confirmed",
      2,
      eta || "eta",
      "delivery",
      today,
    );
  }
  const mail = latestMail(deal);
  const mailDelta = dayDelta(mail, today);
  if (
    !eta &&
    !shipmentReleased(deal) &&
    etdDelta != null &&
    etdDelta <= -3 &&
    mailDelta != null &&
    mailDelta >= -90
  ) {
    return row(
      deal,
      "delivery_risk",
      "Sail date passed, no arrival date",
      2,
      etd || "etd",
      "delivery",
      today,
    );
  }
  return null;
}

function docsRow(deal: Deal, today: string): EarlyWarning | null {
  const missing = deal.docsPack?.missing?.length || 0;
  const etd = asDay(deal.booking?.etd);
  const etdDelta = dayDelta(etd, today);
  if (missing > 0 && etdDelta != null && etdDelta >= -7 && etdDelta <= Math.max(14, horizonDays(today))) {
    return row(
      deal,
      "action_needed",
      `Docs missing: ${deal.docsPack?.missing.join(", ")}`,
      4,
      etd || "docs",
      "docs",
      dueOn(etd, today),
    );
  }
  return null;
}

function cutoffDates(text: string, mailDay: string | null) {
  const out: string[] = [];
  for (const iso of text.match(/\d{4}-\d{2}-\d{2}/g) || []) out.push(iso);
  for (const raw of text.match(/\b\d{1,2}[./]\d{1,2}[./]\d{4}\b/g) || []) {
    const m = raw.match(/(\d{1,2})[./](\d{1,2})[./](\d{4})/);
    if (!m) continue;
    out.push(`${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`);
  }
  if (mailDay && /\btomorrow\b/i.test(text)) out.push(addDays(mailDay, 1));
  if (mailDay) {
    for (const m of text.matchAll(/\+\s*(\d+)\s*days?\b/gi)) {
      out.push(addDays(mailDay, Number(m[1])));
    }
  }
  return out;
}

function cutoffRow(deal: Deal, today: string): EarlyWarning | null {
  const text = deal.booking?.cutOffs || "";
  if (!text) return null;
  const etdDelta = dayDelta(asDay(deal.booking?.etd), today);
  if (etdDelta != null && etdDelta < 0) return null;
  const hit = cutoffDates(text, latestMail(deal)).find((d) => {
    const delta = dayDelta(d, today);
    return delta != null && delta >= -2 && delta <= horizonDays(today);
  });
  if (!hit) return null;
  return row(deal, "action_needed", "Booking cut-off", 4, hit, "cutoff", dueOn(hit, today));
}

function mismatchRow(deal: Deal, today: string): EarlyWarning | null {
  if (deal.commercialModel === "trader_principal") return null;
  const check = checkPo(deal);
  // A figure the reader could not find is a data gap, not a risk to the order: only real disagreements warn.
  const highs = check.all.filter((i) => i.severity === "high" && !i.gap);
  const mailDelta = dayDelta(latestMail(deal), today);
  if (mailDelta == null || mailDelta < -90) return null;
  if (!highs.length) {
    // Totals more than 5% apart (a wide agent margin, or a wrong figure) still warn.
    const buyer = deal.po?.totalAmount;
    const factory = deal.pi?.totalAmount;
    if (!buyer || !factory || Math.abs(buyer - factory) / Math.max(buyer, factory) <= 0.05) return null;
    return row(deal, "po_risk", "Buyer and factory amounts differ", 3, "mismatch", "mismatch", today);
  }
  const more = highs.length > 2 ? ` (+${highs.length - 2} more)` : "";
  const reason = `${highs
    .slice(0, 2)
    .map((i) => i.message)
    .join("; ")}${more}`;
  return row(deal, "po_risk", reason, 3, "mismatch", "mismatch", today);
}

function skipDeal(deal: Deal) {
  return Boolean(
    deal.portfolioSeed || deal.showcase || deal.id.startsWith("bob-"),
  );
}

/** Rows for the selected book, plus one book row when extracts failed. */
export function collectEarlyWarnings(
  deals: Deal[],
  opts?: { failedExtracts?: number; now?: number },
): EarlyWarning[] {
  const today = kolkataDay(opts?.now ?? Date.now());
  const rows: EarlyWarning[] = [];
  const failed = opts?.failedExtracts || 0;
  if (failed > 0) {
    rows.push(
      row(
        null,
        "action_needed",
        `${failed} mailbox extracts failed`,
        0,
        "failed",
        "failed",
        today,
      ),
    );
  }
  for (const deal of deals) {
    if (skipDeal(deal)) continue;
    const hits = [
      paymentRow(deal, today),
      deliveryRow(deal, today),
      docsRow(deal, today),
      cutoffRow(deal, today),
      mismatchRow(deal, today),
      arrivalRow(deal, today),
    ];
    for (const hit of hits) if (hit) rows.push(hit);
    rows.push(...installmentRows(deal, today));
    rows.push(...signalRows(deal, today));
  }
  rows.sort(
    (a, b) =>
      a.sortBand - b.sortBand ||
      a.sortKey.localeCompare(b.sortKey) ||
      a.dealCode.localeCompare(b.dealCode),
  );
  return uniqueIds(rows);
}

/**
 * Row ids are React keys. A book holding two deals with the same id (or one deal
 * yielding two rows of a kind) would collide, so repeats get a `~n` suffix.
 * Rows and their order are unchanged; the first occurrence keeps its plain id.
 */
function uniqueIds(rows: EarlyWarning[]): EarlyWarning[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const n = seen.get(r.id) ?? 0;
    seen.set(r.id, n + 1);
    return n ? { ...r, id: `${r.id}~${n}` } : r;
  });
}

/** Today in Asia/Kolkata (YYYY-MM-DD), the calendar the warnings use. */
export function warningToday(now: number = Date.now()) {
  return kolkataDay(now);
}

/** Which window a warning falls in: today (incl. overdue), the next 7 days, or later this month. */
export function warningWindow(w: Pick<EarlyWarning, "dueDay">, today: string): WarningWindow {
  const delta = dayDelta(w.dueDay, today) ?? 0;
  if (delta <= 0) return "today";
  if (delta <= 7) return "week";
  return "month";
}

/** Rows split by window, plus the count in each. */
export function splitByWindow(rows: EarlyWarning[], today: string) {
  const out: Record<WarningWindow, EarlyWarning[]> = { today: [], week: [], month: [] };
  for (const r of rows) out[warningWindow(r, today)].push(r);
  return out;
}
