/**
 * The order process as stage records (/orders timeline): for every stage of a PO, who on the team
 * handled it, the rules it is checked against and whether they were followed, and what someone
 * confirmed by hand when the mail shows nothing.
 *
 *   owner     the team person who wrote on the stage's emails (sender 3, To 1.5, Cc ignored, the
 *             newest email's sender +4), else the order's owner from Team & deals
 *   rules     STEP_POLICIES: each has a code, the department that owns it and a check on the order
 *   records   a stage confirmed by hand ("done on 12 Dec", "not needed"), saved per order
 *             (mail_records kind "order_step", see orderStepStore.ts)
 *
 * Client-safe and pure.
 */
import { emailsIn, isTeamEmail, namesIn } from "@/lib/trade/people/people";
import type { Deal } from "@/types/trade";
import type { Bone, OrderFish } from "./orderFishbone";

/** Floor for a trading order's margin (POL-FIN-001). */
const MARGIN_FLOOR = 8;

export type StepStatus = "done" | "not_needed";

/** A stage confirmed by hand. */
export interface StepRecord {
  stage: string;
  status: StepStatus;
  /** When it happened, YYYY-MM-DD. */
  date: string;
  by: string;
  note: string | null;
  at: string;
}

/** Order key (processed_deals id, deal.mailboxSourceId) → stage key → record. */
export type StepRecords = Record<string, Record<string, StepRecord>>;

export const stepKeyOf = (deal: Pick<Deal, "id" | "mailboxSourceId">) => deal.mailboxSourceId || deal.id;

/** The department that runs each stage. */
export const STAGE_DEPT: Record<string, string> = {
  order: "Merchandising",
  production: "Production and QA",
  booking: "Logistics",
  docs: "Documentation",
  payment: "Accounts",
};

/** What a stage takes in and what it hands on: shown when the mail shows nothing. */
export const STAGE_IO: Record<string, { input: string; output: string }> = {
  order: { input: "Buyer PO", output: "Factory PI matched to the PO" },
  production: { input: "PI and ready date", output: "Goods ready, inspection passed" },
  booking: { input: "Ready date, CBM", output: "Booking with vessel and ETD" },
  docs: { input: "B/L draft, invoice, packing list", output: "Full document set to the buyer" },
  payment: { input: "Document set, payment terms", output: "Buyer payment received" },
};

export type RuleState = "followed" | "breached" | "unchecked" | "not_due";

export interface RuleCheck {
  state: RuleState;
  /** One line on what was found. */
  why: string;
}

export interface StepPolicy {
  code: string;
  stage: string;
  rule: string;
  /** Department that owns the rule. */
  owner: string;
  /** Null when the rule does not apply to this order (e.g. margin on an agency order). */
  check: (o: OrderFish, b: Bone) => RuleCheck | null;
}

const INSPECTION = /\b(inspection|qc\b|aql\b|final random)/i;

const notDue = (b: Bone): RuleCheck | null => (b.state === "future" ? { state: "not_due", why: "Stage not reached yet" } : null);

/** "Within N days" on the stage's own standard. */
function withinStandard(code: string, stage: string, rule: string, owner: string): StepPolicy {
  return {
    code,
    stage,
    rule,
    owner,
    check: (_o, b) => {
      const pending = notDue(b);
      if (pending) return pending;
      if (b.days === null) return { state: "unchecked", why: "No start date in the mail" };
      if (b.days > b.def.sla) return { state: "breached", why: `${b.days} d against ${b.def.sla}` };
      if (b.state === "now") return { state: "followed", why: `${b.days} d so far, standard ${b.def.sla}` };
      return { state: "followed", why: `${b.days} d, standard ${b.def.sla}` };
    },
  };
}

/** The rules every stage is checked against. */
export const STEP_POLICIES: StepPolicy[] = [
  withinStandard("POL-ORD-001", "order", "PO and PI exchanged within 7 days", "Merchandising"),
  {
    code: "POL-ORD-002",
    stage: "order",
    rule: "PI must match the PO on quantity and ready date",
    owner: "Merchandising",
    check: (o, b) => {
      const d = o.deal.discrepancy;
      if (d && !d.aligned && d.mismatches?.length) return { state: "breached", why: `Differ on ${d.mismatches.length} point${d.mismatches.length > 1 ? "s" : ""}` };
      if (d?.aligned) return { state: "followed", why: "PI matches the PO" };
      if (b.state === "future") return notDue(b);
      const po = o.deal.po;
      const pi = o.deal.pi;
      if (!po || !pi) return { state: "unchecked", why: `${po ? "PI" : pi ? "PO" : "PO and PI"} not read` };
      // Prices differ by design (the PO is the buyer's price, the PI the factory's): compare what must agree.
      const qty = (x: typeof po) => x.lines.reduce((t, l) => t + (l.qty || 0), 0);
      const found: string[] = [];
      let compared = 0;
      const qPo = qty(po);
      const qPi = qty(pi);
      if (qPo && qPi) {
        compared++;
        if (Math.abs(qPo - qPi) > Math.max(1, qPo * 0.01)) found.push(`quantity ${qPi.toLocaleString("en-US")} vs ${qPo.toLocaleString("en-US")}`);
      }
      const tPo = po.readyDate ? Date.parse(po.readyDate) : NaN;
      const tPi = pi.readyDate ? Date.parse(pi.readyDate) : NaN;
      if (Number.isFinite(tPo) && Number.isFinite(tPi)) {
        compared++;
        const late = Math.round((tPi - tPo) / 86_400_000);
        if (late > 7) found.push(`PI ready ${late} d after the PO date`);
      }
      if (found.length) return { state: "breached", why: found.join("; ") };
      if (compared) return { state: "followed", why: compared === 2 ? "Quantity and ready date agree" : qPo && qPi ? "Quantity agrees" : "Ready dates agree" };
      return { state: "unchecked", why: "No quantities or ready dates to compare" };
    },
  },
  {
    code: "POL-FIN-001",
    stage: "order",
    rule: `Margin at least ${MARGIN_FLOOR}%`,
    owner: "Accounts",
    check: (o) => {
      const m = o.margin;
      if (!m || m.kind !== "trader") return null;
      if (m.missing) return { state: "unchecked", why: `${m.missing} missing` };
      return m.pct < MARGIN_FLOOR ? { state: "breached", why: `${m.pct.toFixed(1)}%` } : { state: "followed", why: `${m.pct.toFixed(1)}%` };
    },
  },
  withinStandard("POL-PRD-001", "production", "Production done within 45 days of the PI", "Production and QA"),
  {
    code: "POL-PRD-002",
    stage: "production",
    rule: "Final inspection passed before booking",
    owner: "Production and QA",
    check: (o, b) => {
      // The inspection agent's verdict when there is one, else what the inspection emails say.
      const mails = b.sources.filter((s) => s.kind === "inspection" || INSPECTION.test(s.subject || ""));
      const said = [o.deal.inspection?.overall || "", ...mails.map((s) => `${s.subject || ""} ${s.extractedSummary || ""}`)].join(" ");
      if (/\b(fail(ed)?|reject(ed)?|not ok|re-?inspection)\b/i.test(said)) return { state: "breached", why: "Inspection failed or redone" };
      if (/\b(pass(ed)?|approved|accepted|ok to ship|release)\b/i.test(said)) return { state: "followed", why: "Inspection passed" };
      if (mails.length) return { state: "unchecked", why: `${mails.length} inspection email${mails.length > 1 ? "s" : ""}, result not stated` };
      if (b.state !== "done") return notDue(b) || { state: "not_due", why: "Due before booking" };
      return { state: "unchecked", why: "No inspection email" };
    },
  },
  withinStandard("POL-BKG-001", "booking", "Booking confirmed within 10 days of goods ready", "Logistics"),
  withinStandard("POL-DOC-001", "docs", "Documents sent within 10 days of shipping", "Documentation"),
  {
    code: "POL-DOC-002",
    stage: "docs",
    rule: "Full document set before payment is asked",
    owner: "Documentation",
    check: (o, b) => {
      const pack = o.deal.docsPack;
      if (b.state === "future") return notDue(b);
      if (!pack) return { state: "unchecked", why: "No document check in the mail" };
      if (!pack.missing.length) return { state: "followed", why: "All documents in hand" };
      if (b.state === "done") return { state: "breached", why: `Missing: ${pack.missing.slice(0, 3).join(", ")}` };
      return { state: "not_due", why: `${pack.missing.length} still to come` };
    },
  },
  {
    code: "POL-PAY-001",
    stage: "payment",
    rule: "Buyer pays by the due date",
    owner: "Accounts",
    check: (o, b) => {
      const overdue = o.deal.payment?.status === "overdue" || Boolean(o.deal.paymentSchedule?.checkpoints?.some((c) => c.side === "buyer" && c.status === "overdue"));
      if (overdue) return { state: "breached", why: "Payment overdue" };
      if (o.deal.payment?.status === "paid") return { state: "followed", why: "Paid" };
      return notDue(b) || { state: "not_due", why: "Not due yet" };
    },
  },
];

export const policyByCode = (code: string) => STEP_POLICIES.find((p) => p.code === code);

export interface StepRule {
  policy: StepPolicy;
  check: RuleCheck;
}

export function rulesFor(o: OrderFish, b: Bone): StepRule[] {
  return STEP_POLICIES.filter((p) => p.stage === b.def.key)
    .map((policy) => ({ policy, check: policy.check(o, b) }))
    .filter((r): r is StepRule => r.check !== null);
}

/** A team person as the page knows them (Team & deals). */
export interface TeamPerson {
  id: string;
  name: string;
  emails: string[];
  kind: "person" | "shared";
  isActive?: boolean;
}

export interface StepOwner {
  name: string;
  email: string | null;
  /** mail = wrote on this stage's emails; order = the order's owner (nobody wrote on this stage). */
  from: "mail" | "order";
  /** Shared desk (accounts@, docs@) rather than a person. */
  desk: boolean;
  /** Sent mail on the stage (else only written to). */
  sent: boolean;
}

const titleCase = (s: string) => s.replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).trim();

/**
 * Who handled a stage: weigh the team addresses on its emails (sender 3, To 1.5, Cc ignored; the
 * newest email's sender +4). A person beats a shared desk; with no team mail on the stage, the
 * order's owner.
 */
export function stepOwner(
  b: Bone,
  people: TeamPerson[],
  orderOwnerId: string | null,
  /** The order's team mail ([date, sender, To]) and the stage's span, for when its emails carry no addresses. */
  history?: { mail: [string, string, string[]][]; from: number; to: number },
): StepOwner | null {
  const byEmail = new Map<string, TeamPerson>();
  for (const p of people) for (const e of p.emails) byEmail.set(e.toLowerCase(), p);
  const weight = new Map<string, number>();
  const senders = new Set<string>();
  const names: Record<string, string> = {};
  const add = (email: string, w: number) => {
    if (!isTeamEmail(email) && !byEmail.has(email)) return;
    weight.set(email, (weight.get(email) || 0) + w);
  };
  const sorted = [...b.sources].sort((a, z) => (a.receivedAt || "").localeCompare(z.receivedAt || ""));
  sorted.forEach((s, i) => {
    Object.assign(names, namesIn(s.from), namesIn(s.to));
    const from = emailsIn(s.from)[0];
    if (from) {
      add(from, 3 + (i === sorted.length - 1 ? 4 : 0));
      senders.add(from);
    }
    for (const t of emailsIn(s.to)) add(t, 1.5);
  });
  if (!weight.size && history) {
    const inSpan = history.mail.filter(([at]) => {
      const t = Date.parse(at);
      return t >= history.from && t < history.to;
    });
    inSpan.sort((a, z) => a[0].localeCompare(z[0]));
    inSpan.forEach(([, from, to], i) => {
      add(from, 3 + (i === inSpan.length - 1 ? 4 : 0));
      senders.add(from);
      for (const t of to) add(t, 1.5);
    });
  }
  const ranked = [...weight].map(([email, w]) => {
    const p = byEmail.get(email);
    const desk = p ? p.kind === "shared" : /^(accounts?|docs?|documents|shipping|logistics|export|exports|info|sales|ops|purchase|finance)@/.test(email);
    return { email, w, p, desk };
  });
  ranked.sort((a, z) => Number(a.desk) - Number(z.desk) || Number(a.p?.isActive === false) - Number(z.p?.isActive === false) || z.w - a.w);
  const top = ranked[0];
  if (top) {
    const name = top.p?.name || names[top.email]?.replace(/\bsnspl\b/i, "").trim() || titleCase(top.email.slice(0, top.email.indexOf("@")));
    return { name, email: top.email, from: "mail", desk: top.desk, sent: senders.has(top.email) };
  }
  const owner = orderOwnerId ? people.find((p) => p.id === orderOwnerId) : undefined;
  return owner ? { name: owner.name, email: owner.emails[0] || null, from: "order", desk: owner.kind === "shared", sent: false } : null;
}
