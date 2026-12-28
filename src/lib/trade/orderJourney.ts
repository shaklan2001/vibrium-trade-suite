/**
 * An order's journey after the PO: 13 steps from the buyer PO to SNSPL's commission,
 * the one thing to do next, and when each step is expected.
 *
 * Expected dates = PO date + the usual number of days for that step. Once the ship
 * has sailed, the steps after it count from the sailing date. If the current step is
 * late, every later step moves by the same delay.
 *
 * The day counts come from the PO master (SNSPL_PO_MASTER.xlsx, Dec 2026): of 889
 * POs, 198 carry a PO date; the medians from PO date to the date an order reached a
 * status are below ("history", with the number of orders). The rest are estimates
 * from the 12 Dec walkthrough ("estimate"). No PO has both a sailing and an arrival
 * date yet, so time at sea is taken as 30 days. Re-measure as dated orders come in.
 *
 * Used by Orders by buyer (/orders, from mail) and PO Master (/po-master, from the workbook).
 */

const DAY = 86_400_000;

export type MilestoneKey =
  | "buyer_po"
  | "factory_po"
  | "factory_confirms"
  | "release"
  | "production"
  | "booking"
  | "lab_test"
  | "departure"
  | "docs_sent"
  | "docs_received"
  | "arrived"
  | "payment_release"
  | "commission";

export interface MilestoneDef {
  key: MilestoneKey;
  label: string;
  /** Stage on the SNSPL process map (/docs), 1–8. */
  stage: number;
  /** Step on the process map that covers it. */
  step: string;
  /** Stage on the Orders by buyer fishbone (orderFishbone BONES index). */
  bone: number;
  /** Usual days after the PO date. */
  days: number;
  /** history = measured on past orders; estimate = no dated orders yet. */
  basis: "history" | "estimate";
  /** Past orders behind a history figure. */
  orders?: number;
  why: string;
  /** Food and treats only (lab report before the goods go to port). */
  optional?: boolean;
  /** A passed step with no paper for it is flagged. */
  needsPaper?: boolean;
  /** What to do while the order sits on this step. */
  owner: string;
  now: string;
  todo: string[];
}

export const MILESTONES: MilestoneDef[] = [
  {
    key: "buyer_po",
    label: "Buyer PO & PI",
    stage: 3,
    step: "3.3",
    bone: 0,
    days: 0,
    basis: "history",
    orders: 49,
    why: "Buyer PO papers are dated the same day.",
    owner: "Merchandiser",
    now: "Get the buyer PO and PI confirmed",
    todo: ["Find or ask for the buyer PO", "Make sure the PI carries the buyer's item numbers"],
  },
  {
    key: "factory_po",
    label: "Factory PO",
    stage: 3,
    step: "3.5",
    bone: 0,
    days: 2,
    basis: "estimate",
    why: "No dated factory POs in the mail yet.",
    needsPaper: true,
    owner: "Merchandiser",
    now: "Send the PO to the factory",
    todo: ["Forward the PO to the factory (vendor PO)", "Fix payment terms for this buyer and factory"],
  },
  {
    key: "factory_confirms",
    label: "Factory confirms",
    stage: 3,
    step: "3.13",
    bone: 0,
    days: 3,
    basis: "history",
    orders: 33,
    why: "Orders reach Confirmed in about 3 days.",
    needsPaper: true,
    owner: "Merchandiser",
    now: "Get the factory to confirm the PO",
    todo: ["Get the factory's PI or written confirmation", "Check items, prices and quantities match the buyer PO"],
  },
  {
    key: "release",
    label: "Release",
    stage: 4,
    step: "4.1",
    bone: 1,
    days: 7,
    basis: "estimate",
    why: "Artwork and release usually within a week.",
    owner: "Merchandiser",
    now: "Release the order for production",
    todo: ["Check the artwork is released", "Make sure the RFM is in the buyer's system, where the buyer needs one"],
  },
  {
    key: "production",
    label: "Production & QC",
    stage: 5,
    step: "5.3",
    bone: 1,
    days: 32,
    basis: "estimate",
    why: "About a week before booking.",
    owner: "Quality",
    now: "Follow production and get the inspection result",
    todo: ["Ask the factory for a ready date", "Wait for the 80% ready mail", "Get the inspection report"],
  },
  {
    key: "booking",
    label: "Booking & loading",
    stage: 6,
    step: "6.1",
    bone: 2,
    days: 39,
    basis: "history",
    orders: 36,
    why: "Orders reach Booked in about 39 days.",
    owner: "Logistics",
    now: "Book the container and track stuffing",
    todo: [
      "Send the packing list and container number to the forwarder (never the invoice)",
      "Shipping bill, VGM and e-dispatch",
      "Send container photos to the buyer",
    ],
  },
  {
    key: "lab_test",
    label: "Lab test",
    stage: 6,
    step: "6.10",
    bone: 2,
    days: 43,
    basis: "estimate",
    why: "Lab report about 4 days after booking (food only).",
    optional: true,
    owner: "QA and Logistics",
    now: "Get the lab report before the goods go to port",
    todo: ["Send samples to the lab", "Move the goods to the port once the report is in"],
  },
  {
    key: "departure",
    label: "Departure from port",
    stage: 6,
    step: "6.9",
    bone: 2,
    days: 56,
    basis: "history",
    orders: 23,
    why: "Orders reach Shipped in about 56 days.",
    owner: "Logistics",
    now: "Confirm the ship has sailed",
    todo: ["Get the sailing date from the forwarder", "Approve the B/L draft"],
  },
  {
    key: "docs_sent",
    label: "Shipping docs sent",
    stage: 7,
    step: "7.6",
    bone: 3,
    days: 63,
    basis: "estimate",
    why: "Final documents about a week after sailing.",
    owner: "Documentation",
    now: "Cross-check and send the final document set",
    todo: [
      "Cross-check the invoice, packing list and B/L",
      "Health certificate, if the goods need one",
      "Send the final set to the buyer's documentation team",
    ],
  },
  {
    key: "docs_received",
    label: "Buyer receives docs",
    stage: 7,
    step: "7.9",
    bone: 3,
    days: 71,
    basis: "history",
    orders: 72,
    why: "Orders reach Invoiced in about 71 days.",
    owner: "Documentation",
    now: "Confirm the buyer has the documents",
    todo: ["Get the buyer's confirmation that the set arrived", "Telex release or surrender once paid"],
  },
  {
    key: "arrived",
    label: "Arrived at port",
    stage: 8,
    step: "8.7",
    bone: 3,
    days: 86,
    basis: "estimate",
    why: "About 30 days at sea from India; no arrival history yet.",
    owner: "Logistics",
    now: "Track arrival at the buyer's port",
    todo: ["Track the arrival date with the forwarder", "Tell the buyer when it lands"],
  },
  {
    key: "payment_release",
    label: "Payment release",
    stage: 8,
    step: "8.8",
    bone: 4,
    days: 93,
    basis: "estimate",
    why: "About a week after arrival.",
    owner: "Finance",
    now: "Chase payment and release the factory's money",
    todo: ["Chase the buyer at the agreed terms", "Record proof of payment when it arrives", "Release the factory payment"],
  },
  {
    key: "commission",
    label: "SNSPL commission",
    stage: 8,
    step: "8.4",
    bone: 4,
    days: 100,
    basis: "estimate",
    why: "About two weeks after arrival.",
    owner: "Finance",
    now: "Raise the SNSPL commission invoice",
    todo: ["Raise the commission invoice", "Track commission received", "Close the PO"],
  },
];

const INDEX = Object.fromEntries(MILESTONES.map((m, i) => [m.key, i])) as Record<MilestoneKey, number>;
/** Position of each step in MILESTONES. */
export const MILESTONE_INDEX: Readonly<Record<MilestoneKey, number>> = INDEX;
const DEPARTURE = INDEX.departure;

/** Where an order sits, by its PO master status. */
const STATUS_STEP: Record<string, number> = {
  Draft: INDEX.buyer_po,
  Confirmed: INDEX.release,
  Inspection: INDEX.production,
  Booked: INDEX.booking,
  Shipped: INDEX.docs_sent,
  "Docs issued": INDEX.docs_received,
  Invoiced: INDEX.payment_release,
  "Partially paid": INDEX.payment_release,
  "Commission pending": INDEX.commission,
  Paid: MILESTONES.length,
  Closed: MILESTONES.length,
};

export function stepOfPoStatus(status: string | null | undefined): number {
  return STATUS_STEP[String(status || "").trim()] ?? INDEX.buyer_po;
}

const FOOD = /\b(food|foods|treat|treats|chew|chews|jerky|biscuit|biscuits|snack|snacks|edible|bector|ruparel)\b/i;

/** Food and treats go to a lab before the port; everything else skips that step. */
export function looksLikeFood(...texts: (string | null | undefined)[]): boolean {
  return texts.some((t) => Boolean(t && FOOD.test(t)));
}

export type JourneyState = "done" | "now" | "later" | "skip" | "missing";

export interface JourneyStep {
  def: MilestoneDef;
  index: number;
  state: JourneyState;
  /** ISO day, set on steps not done yet when the PO date is known. */
  expected: string | null;
  /** Days the current step is past its expected date. */
  lateDays: number;
}

export interface Journey {
  steps: JourneyStep[];
  current: JourneyStep | null;
  closed: boolean;
  /** Steps that count for this order (the lab test only for food). */
  total: number;
  done: number;
  lateDays: number;
  /** True when no PO date is known, so no dates can be shown. */
  undated: boolean;
}

export interface JourneyInput {
  /** Index into MILESTONES of the step in progress; MILESTONES.length = closed. */
  current: number;
  orderDate?: string | null;
  sailedOn?: string | null;
  food?: boolean;
  /** Passed key steps with no paper for them are shown as missing. */
  hasPaper?: Partial<Record<MilestoneKey, boolean>>;
  now?: number;
}

const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const parse = (s?: string | null) => {
  if (!s) return NaN;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : NaN;
};

export function buildJourney(input: JourneyInput): Journey {
  const now = input.now ?? Date.now();
  const food = Boolean(input.food);
  let current = Math.max(0, Math.min(input.current, MILESTONES.length));
  // The lab test is skipped for non-food orders: an order "on" it is really on the next step.
  if (!food && MILESTONES[current]?.optional) current += 1;
  const closed = current >= MILESTONES.length;
  const base = parse(input.orderDate);
  const sailed = parse(input.sailedOn);

  const steps: JourneyStep[] = MILESTONES.map((def, index) => {
    let state: JourneyState = index < current ? "done" : index === current ? "now" : "later";
    if (def.optional && !food) state = "skip";
    if (state === "done" && def.needsPaper && input.hasPaper && input.hasPaper[def.key] === false) state = "missing";
    let expected: string | null = null;
    if ((state === "now" || state === "later") && Number.isFinite(base)) {
      const t =
        Number.isFinite(sailed) && index > DEPARTURE
          ? sailed + (def.days - MILESTONES[DEPARTURE].days) * DAY
          : base + def.days * DAY;
      expected = iso(t);
    }
    return { def, index, state, expected, lateDays: 0 };
  });

  const cur = steps.find((s) => s.state === "now") || null;
  if (cur?.expected) {
    const late = Math.floor((now - Date.parse(cur.expected)) / DAY);
    if (late > 0) {
      cur.lateDays = late;
      // Later steps cannot come before the late one is done: push them by the same delay.
      for (const s of steps) {
        if (s.index > cur.index && s.expected) s.expected = iso(Date.parse(s.expected) + late * DAY);
      }
    }
  }

  const counted = steps.filter((s) => s.state !== "skip");
  return {
    steps,
    current: cur,
    closed,
    total: counted.length,
    done: counted.filter((s) => s.state === "done" || s.state === "missing").length,
    lateDays: cur?.lateDays || 0,
    undated: !Number.isFinite(base),
  };
}

/**
 * Orders by buyer: the fishbone has five stages (PO and PI, production, booking,
 * documents, payment). Within the first one, the PO and PI on the thread tell how far
 * the order got; elsewhere the order sits on the stage's first step.
 */
export function stepOfFishbone(o: { current: number; po: string | null; pi: string | null }): number {
  if (o.current >= 5) return MILESTONES.length;
  if (o.current === 0) {
    if (o.po && o.pi) return INDEX.release;
    if (o.po) return INDEX.factory_po;
    return INDEX.buyer_po;
  }
  if (o.current === 1) return INDEX.production;
  if (o.current === 2) return INDEX.booking;
  if (o.current === 3) return INDEX.docs_sent;
  return INDEX.payment_release;
}

const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function journeyDay(isoDay: string | null, now = Date.now()): string {
  if (!isoDay) return "—";
  const d = new Date(isoDay);
  if (Number.isNaN(d.getTime())) return "—";
  const sameYear = d.getUTCFullYear() === new Date(now).getUTCFullYear();
  return `${d.getUTCDate()} ${MO[d.getUTCMonth()]}${sameYear ? "" : ` ${d.getUTCFullYear()}`}`;
}

/** "usually 39 days after PO · from 36 past orders" */
export function expectedBasis(def: MilestoneDef): string {
  if (def.days === 0) return `the same day as the PO · from ${def.orders} past orders`;
  return def.basis === "history"
    ? `usually ${def.days} days after PO · from ${def.orders} past orders`
    : `about ${def.days} days after PO · estimate, no history yet`;
}
