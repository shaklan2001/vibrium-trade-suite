/**
 * Order plan engine: what goes in and what comes out.
 * Design: docs/plans/2026-12-28-order-plan-design.md.
 *
 * Every date is an ISO day (YYYY-MM-DD) and every duration counts calendar days.
 */

export type IsoDay = string;

export type ActivityKind = "task" | "milestone" | "gate" | "wait" | "sailing" | "payment";

export type DurationBasis = "history" | "stated" | "contract" | "estimate" | "assumption";

export interface Duration {
  min: number;
  likely: number;
  max: number;
  basis: DurationBasis;
  /** Set when the duration comes from the assumption register. */
  assumptionId?: string;
}

/** Money an activity stands for (a payment node). */
export interface Money {
  entity: "SNSPL" | "GLOBAL_PRAISE";
  leg: "buyer_advance" | "buyer_balance" | "factory_advance" | "factory_balance" | "commission";
  payer: string;
  payee: string;
  currency: string;
  amount: number;
}

export interface PlanActivityInput {
  /** Instance id, unique in the plan (e.g. "L01:production"). */
  id: string;
  /** Activity master code (e.g. "production"). */
  code: string;
  label: string;
  kind: ActivityKind;
  /** Ignored for a sailing: the vessel timetable decides. */
  duration: Duration;
  owner?: string | null;
  /** Who hears about it when the intervention date passes without confirmation. */
  escalateTo?: string | null;
  /** Days a corrective action needs: intervention date = latest finish − this. */
  recoveryDays?: number;
  /** Days before the forecast finish to look for evidence. */
  checkLeadDays?: number;
  /** "undecided" is planned as if it applies, and asks for a decision. */
  applies?: "yes" | "no" | "undecided";
  completionTest?: string;
  /** Sailing activities: the lane whose timetable they follow. */
  lane?: string;
  money?: Money;
  /** The activity that confirms this money arrived and was matched. */
  settledBy?: string;
}

export interface PlanEdge {
  from: string;
  to: string;
  /** FS: `to` starts after `from` finishes (default). SS: `to` starts after `from` starts. */
  type?: "FS" | "SS";
  /** Days added on the edge (a payment 30 days after the B/L is an edge with lag 30). */
  lag?: number;
}

export interface SailingLane {
  id: string;
  /** Goods must be at the port this many days before the vessel sails. */
  cutoffDays: number;
  /** Known departures. */
  departures?: IsoDay[];
  /** A regular service: a departure every `every` days from `from`. */
  weekly?: { from: IsoDay; every: number };
}

/** A date an activity must finish by. */
export interface PlanTarget {
  activityId: string;
  latestFinish: IsoDay;
  source: "commitment" | "lc" | "certificate" | "assumption";
  /** Where it was agreed: PO, clause, message. */
  ref: string;
  /** Set when the date is assumed, not agreed. */
  assumptionId?: string;
}

export type FactKind = "started" | "finished" | "reported_forecast" | "booked" | "not_applicable";

export interface PlanFact {
  activityId: string;
  kind: FactKind;
  /**
   * When it happened. For a reported forecast, the date someone said it will finish; for a booking,
   * the booked sailing date. Null when it is known to have happened but not when.
   */
  on: IsoDay | null;
  /** Booked sailing only: the carrier's cutoff, when known. */
  cutoff?: IsoDay;
  /** When the system first learned it (ISO day or timestamp). Facts known after `asOf` are ignored. */
  knownAt: string;
  source?: string;
  ref?: string;
}

export interface PlanAssumption {
  id: string;
  /** What was assumed: "deliver_by", "payment_terms", "lead_time:production"… */
  input: string;
  owner: string | null;
  clarifyBy: IsoDay;
  question: string;
  status: "open" | "answered" | "expired";
}

export interface PlanInput {
  /** The knowledge cut-off: the day the plan is computed for. */
  asOf: IsoDay;
  /** Day the first activities start from (the PO date, or the day the order was first seen). */
  startOn: IsoDay;
  startAssumptionId?: string;
  activities: PlanActivityInput[];
  edges: PlanEdge[];
  lanes?: SailingLane[];
  targets?: PlanTarget[];
  facts?: PlanFact[];
  assumptions?: PlanAssumption[];
}

/**
 * done            finished (date may be unknown)
 * unobserved      happened before we saw the order: a later activity has evidence, this one has none
 * in_progress     started, or due to have started
 * not_started     starts after `asOf`
 * unconfirmed     its forecast finish has passed and nothing confirms it; forecast moved to `asOf`
 * not_applicable  does not apply to this order (passes its predecessors' dates through)
 */
export type ActivityState = "done" | "unobserved" | "in_progress" | "not_started" | "unconfirmed" | "not_applicable";

/** What set an activity's latest finish. */
export type Binding =
  | { kind: "target"; source: PlanTarget["source"]; ref: string; assumptionId?: string }
  | { kind: "successor"; activityId: string };

export interface SailingChoice {
  etd: IsoDay;
  cutoff: IsoDay;
}

export interface SailingResult extends SailingChoice {
  /** The booked sailing is used. */
  booked: boolean;
  /** The goods miss the booked sailing's cutoff: the next departure is used. */
  rebooked: boolean;
}

export interface ActivityResult {
  id: string;
  code: string;
  label: string;
  kind: ActivityKind;
  owner: string | null;
  state: ActivityState;
  /** Forward pass: earliest start and finish (likely durations). */
  es: IsoDay | null;
  ef: IsoDay | null;
  /** Forward pass with min and max durations. */
  efMin: IsoDay | null;
  efMax: IsoDay | null;
  /** The forecast finish before it was moved to `asOf` (set when unconfirmed). */
  expectedBy: IsoDay | null;
  /** Backward pass: latest start and finish that keep every target. */
  ls: IsoDay | null;
  lf: IsoDay | null;
  /** lf − ef in days. Negative: a target is broken on the current forecast. */
  slack: number | null;
  interveneOn: IsoDay | null;
  nextCheckOn: IsoDay | null;
  /** The predecessor that set `es`. */
  driver: string | null;
  binding: Binding | null;
  durationUsed: number | null;
  durationBasis: DurationBasis | "actual";
  /** A stated date or a finish confirms the timing; silence does not. */
  confirmed: boolean;
  /** Sailing activities: the vessel the forecast uses. */
  sailing: SailingResult | null;
  /** Sailing activities: the last vessel that still meets the targets. */
  lastSafeSailing: SailingChoice | null;
  /** Assumptions behind `ef` and behind `lf`. */
  efAssumptions: string[];
  lfAssumptions: string[];
}

export type TaskKind = "plan_breach" | "expected_missing" | "escalate" | "check" | "decide" | "assumption_due";

/** What slips if an activity finishes on `lateOn` instead of `onTimeOn` (a computed what-if). */
export interface Consequence {
  activityId: string;
  onTimeOn: IsoDay;
  lateOn: IsoDay;
  /** The first sailing that changes. */
  sailing: { activityId: string; from: IsoDay; to: IsoDay } | null;
  /** Targets broken in the late case. */
  commitments: { activityId: string; target: IsoDay; forecast: IsoDay; lateDays: number }[];
  /** Payment activities that move. */
  cash: { activityId: string; from: IsoDay; to: IsoDay; days: number }[];
}

export interface PlanTask {
  kind: TaskKind;
  activityId: string | null;
  assumptionId: string | null;
  owner: string | null;
  /** The day to act. On or before `asOf` means now. */
  actOn: IsoDay;
  now: boolean;
  title: string;
  closureTest: string | null;
  consequence: Consequence | null;
}

export interface CashResult {
  activityId: string;
  entity: Money["entity"];
  leg: Money["leg"];
  payer: string;
  payee: string;
  currency: string;
  amount: number;
  dueOn: IsoDay | null;
  matchedOn: IsoDay | null;
  state: ActivityState;
}

export interface CommitmentForecast {
  activityId: string;
  target: IsoDay;
  source: PlanTarget["source"];
  assumed: boolean;
  forecast: IsoDay | null;
  lateDays: number;
}

export interface PlanResult {
  asOf: IsoDay;
  /** In dependency order. */
  activities: ActivityResult[];
  /** Earliest first. */
  tasks: PlanTask[];
  cash: CashResult[];
  summary: {
    /** Lowest slack among open activities. */
    minSlack: number | null;
    commitments: CommitmentForecast[];
    /** Latest expected matched date of any money. */
    cashMatchedBy: IsoDay | null;
  };
  /** Things the engine could not work out (e.g. no sailing on a lane). */
  problems: string[];
}
