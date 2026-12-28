/**
 * Order plan engine: the forward and backward pass over one order's activity graph.
 *
 *   forward    when each activity will finish: after its last required predecessor, plus its duration.
 *              Facts override the model (a finish, a start, a supplier's stated date). A sailing is the
 *              first vessel whose cutoff the goods make, so two days late at the factory can be seven days
 *              late at sea. Nothing still open can finish before `asOf`: when its forecast passes without
 *              evidence it moves to `asOf` and is marked unconfirmed. Silence moves the forecast; it is
 *              not recorded as a delay.
 *   backward   the latest each activity can finish without breaking a target (deliver-by, L/C dates), back
 *              through the graph. A sailing is the last vessel that still arrives in time; its cutoff binds
 *              the goods.
 *   slack      latest finish − forecast finish. Negative: a target is broken on today's forecast.
 *   intervene  latest finish − the days a corrective action needs.
 *
 * Only facts known by `asOf` are read, so a plan for a past day shows what was known on that day.
 * Pure and deterministic: the same input always gives the same plan.
 * Design: docs/plans/2026-12-28-order-plan-design.md.
 */
import { addDays, dayOf, daysBetween, isIsoDay } from "./days";
import { buildTasks } from "./tasks";
import type {
  ActivityResult,
  ActivityState,
  Binding,
  CashResult,
  Consequence,
  Duration,
  DurationBasis,
  IsoDay,
  PlanActivityInput,
  PlanEdge,
  PlanFact,
  PlanInput,
  PlanResult,
  PlanTarget,
  SailingChoice,
  SailingLane,
  SailingResult,
} from "./types";

type Edge = Required<PlanEdge>;
type Variant = "min" | "likely" | "max";

interface Graph {
  /** Dependency order; ties keep the input order. */
  order: PlanActivityInput[];
  byId: Map<string, PlanActivityInput>;
  preds: Map<string, Edge[]>;
  succs: Map<string, Edge[]>;
  lanes: Map<string, SailingLane>;
  targets: Map<string, PlanTarget[]>;
}

/** The facts on one activity, newest known first wins. */
interface ActivityFacts {
  started?: PlanFact;
  finished?: PlanFact;
  forecast?: PlanFact;
  booked?: PlanFact;
  notApplicable: boolean;
}

interface Context {
  input: PlanInput;
  graph: Graph;
  facts: Map<string, ActivityFacts>;
  unobserved: Set<string>;
}

interface Forward {
  es: IsoDay | null;
  ef: IsoDay | null;
  expectedBy: IsoDay | null;
  state: ActivityState;
  driver: string | null;
  durationBasis: DurationBasis | "actual";
  sailing: SailingResult | null;
  assumptions: string[];
}

interface Backward {
  ls: IsoDay | null;
  lf: IsoDay | null;
  binding: Binding | null;
  assumptions: string[];
  lastSafeSailing: SailingChoice | null;
}

const NO_FACTS: ActivityFacts = { notApplicable: false };
const OPEN: ReadonlySet<ActivityState> = new Set(["in_progress", "not_started", "unconfirmed"]);

export function computePlan(input: PlanInput): PlanResult {
  const graph = buildGraph(input);
  const facts = readFacts(input, graph);
  const ctx: Context = { input, graph, facts, unobserved: inferUnobserved(graph, facts) };
  const problems: string[] = [];

  const likely = forward(ctx, "likely", new Map(), problems);
  const min = forward(ctx, "min", new Map());
  const max = forward(ctx, "max", new Map());
  const back = backward(ctx, problems);

  const activities: ActivityResult[] = graph.order.map((a) => {
    const f = likely.get(a.id)!;
    const b = back.get(a.id)!;
    const af = facts.get(a.id) ?? NO_FACTS;
    const open = OPEN.has(f.state);
    const dated = f.state !== "not_applicable" && f.state !== "unobserved";
    const slack = dated && b.lf && f.ef ? daysBetween(b.lf, f.ef) : null;
    const interveneOn = open && b.lf ? addDays(b.lf, -(a.recoveryDays ?? 0)) : null;
    const checkAt = open && f.ef ? addDays(f.ef, -(a.checkLeadDays ?? 0)) : null;
    const nextCheckOn = [interveneOn, checkAt].filter((d): d is IsoDay => d != null).sort()[0] ?? null;
    const confirmed =
      f.state === "done" || Boolean(af.forecast && (f.es == null || dayOf(af.forecast.knownAt) >= f.es));
    return {
      id: a.id,
      code: a.code,
      label: a.label,
      kind: a.kind,
      owner: a.owner ?? null,
      state: f.state,
      es: f.es,
      ef: f.ef,
      efMin: min.get(a.id)!.ef,
      efMax: max.get(a.id)!.ef,
      expectedBy: f.state === "unconfirmed" ? f.expectedBy : null,
      ls: b.ls,
      lf: b.lf,
      slack,
      interveneOn,
      nextCheckOn,
      driver: f.driver,
      binding: b.binding,
      durationUsed: f.es && f.ef ? daysBetween(f.ef, f.es) : null,
      durationBasis: f.durationBasis,
      confirmed,
      sailing: f.sailing,
      lastSafeSailing: b.lastSafeSailing,
      efAssumptions: f.assumptions,
      lfAssumptions: b.assumptions,
    };
  });

  const byResult = new Map(activities.map((r) => [r.id, r]));
  const forecastKnownOn = new Map<string, IsoDay>();
  for (const [id, af] of facts) if (af.forecast) forecastKnownOn.set(id, dayOf(af.forecast.knownAt));

  const tasks = buildTasks({
    asOf: input.asOf,
    activities,
    inputs: graph.byId,
    assumptions: input.assumptions ?? [],
    forecastKnownOn,
    consequenceOf: (id, lateOn, onTimeOn) => consequence(ctx, id, lateOn, onTimeOn),
  });

  const cash: CashResult[] = graph.order
    .filter((a) => a.money)
    .map((a) => {
      const r = byResult.get(a.id)!;
      return {
        activityId: a.id,
        ...a.money!,
        dueOn: r.ef,
        matchedOn: a.settledBy ? byResult.get(a.settledBy)!.ef : null,
        state: r.state,
      };
    });

  const commitments = [...graph.targets.values()].flat().map((t) => {
    const forecast = byResult.get(t.activityId)!.ef;
    return {
      activityId: t.activityId,
      target: t.latestFinish,
      source: t.source,
      assumed: Boolean(t.assumptionId),
      forecast,
      lateDays: forecast ? Math.max(0, daysBetween(forecast, t.latestFinish)) : 0,
    };
  });
  const openSlack = activities.filter((r) => OPEN.has(r.state) && r.slack != null).map((r) => r.slack!);
  const matched = cash.map((c) => c.matchedOn ?? c.dueOn).filter((d): d is IsoDay => d != null).sort();

  return {
    asOf: input.asOf,
    activities,
    tasks,
    cash,
    summary: {
      minSlack: openSlack.length ? Math.min(...openSlack) : null,
      commitments,
      cashMatchedBy: matched.at(-1) ?? null,
    },
    problems,
  };
}

/* ------------------------------------------------------------------ graph */

function buildGraph(input: PlanInput): Graph {
  if (!isIsoDay(input.asOf)) throw new Error(`asOf is not a date: ${input.asOf}`);
  if (!isIsoDay(input.startOn)) throw new Error(`startOn is not a date: ${input.startOn}`);

  const byId = new Map<string, PlanActivityInput>();
  for (const a of input.activities) {
    if (byId.has(a.id)) throw new Error(`Activity ${a.id} appears twice`);
    byId.set(a.id, a);
  }
  const known = (id: string, where: string) => {
    if (!byId.has(id)) throw new Error(`${where} names an unknown activity: ${id}`);
  };

  const lanes = new Map<string, SailingLane>();
  for (const lane of input.lanes ?? []) {
    for (const d of lane.departures ?? []) if (!isIsoDay(d)) throw new Error(`Lane ${lane.id} has a bad departure: ${d}`);
    if (lane.weekly && (!isIsoDay(lane.weekly.from) || !(lane.weekly.every > 0))) {
      throw new Error(`Lane ${lane.id} has a bad weekly service`);
    }
    lanes.set(lane.id, lane);
  }
  for (const a of input.activities) {
    if (a.kind === "sailing" && !(a.lane && lanes.has(a.lane))) throw new Error(`Sailing ${a.id} needs a known lane`);
    if (a.settledBy) known(a.settledBy, `Activity ${a.id}`);
  }

  const preds = new Map(input.activities.map((a) => [a.id, [] as Edge[]]));
  const succs = new Map(input.activities.map((a) => [a.id, [] as Edge[]]));
  for (const raw of input.edges) {
    const e: Edge = { from: raw.from, to: raw.to, type: raw.type ?? "FS", lag: raw.lag ?? 0 };
    known(e.from, "An edge");
    known(e.to, "An edge");
    preds.get(e.to)!.push(e);
    succs.get(e.from)!.push(e);
  }

  const targets = new Map<string, PlanTarget[]>();
  for (const t of input.targets ?? []) {
    known(t.activityId, "A target");
    if (!isIsoDay(t.latestFinish)) throw new Error(`Target on ${t.activityId} is not a date: ${t.latestFinish}`);
    targets.set(t.activityId, [...(targets.get(t.activityId) ?? []), t]);
  }

  // Dependency order, keeping the input order among activities that are ready together.
  const waiting = new Map(input.activities.map((a) => [a.id, preds.get(a.id)!.length]));
  const order: PlanActivityInput[] = [];
  const placed = new Set<string>();
  while (order.length < input.activities.length) {
    const next = input.activities.find((a) => !placed.has(a.id) && waiting.get(a.id) === 0);
    if (!next) {
      const stuck = input.activities.filter((a) => !placed.has(a.id)).map((a) => a.id);
      throw new Error(`The plan has a loop among: ${stuck.join(", ")}`);
    }
    placed.add(next.id);
    order.push(next);
    for (const e of succs.get(next.id)!) waiting.set(e.to, waiting.get(e.to)! - 1);
  }

  return { order, byId, preds, succs, lanes, targets };
}

/** Facts known by `asOf`, per activity. A later-known fact replaces an earlier one of the same kind. */
function readFacts(input: PlanInput, graph: Graph): Map<string, ActivityFacts> {
  const out = new Map<string, ActivityFacts>();
  const newer = (old: PlanFact | undefined, f: PlanFact) => (!old || f.knownAt >= old.knownAt ? f : old);
  for (const f of input.facts ?? []) {
    if (!graph.byId.has(f.activityId)) throw new Error(`A fact names an unknown activity: ${f.activityId}`);
    if (f.on != null && !isIsoDay(f.on)) throw new Error(`Fact on ${f.activityId} has a bad date: ${f.on}`);
    if (f.cutoff != null && !isIsoDay(f.cutoff)) throw new Error(`Fact on ${f.activityId} has a bad cutoff: ${f.cutoff}`);
    if (!isIsoDay(dayOf(f.knownAt))) throw new Error(`Fact on ${f.activityId} has a bad knownAt: ${f.knownAt}`);
    if (dayOf(f.knownAt) > input.asOf) continue;
    const cur = out.get(f.activityId) ?? { notApplicable: false };
    if (f.kind === "started") cur.started = newer(cur.started, f);
    else if (f.kind === "finished") cur.finished = newer(cur.finished, f);
    else if (f.kind === "reported_forecast") cur.forecast = newer(cur.forecast, f);
    else if (f.kind === "booked") cur.booked = newer(cur.booked, f);
    else cur.notApplicable = true;
    out.set(f.activityId, cur);
  }
  return out;
}

/**
 * An order first seen halfway through its life: when an activity has started or finished, everything
 * before it (finish-to-start) must be done too. Those with no evidence of their own are "unobserved":
 * done, dates unknown. Money is never assumed paid.
 */
function inferUnobserved(graph: Graph, facts: Map<string, ActivityFacts>): Set<string> {
  const out = new Set<string>();
  const seen = new Set<string>();
  const stack = [...facts].filter(([, f]) => f.started || f.finished).map(([id]) => id);
  while (stack.length) {
    const id = stack.pop()!;
    for (const e of graph.preds.get(id)!) {
      if (e.type !== "FS" || seen.has(e.from)) continue;
      seen.add(e.from);
      const a = graph.byId.get(e.from)!;
      const f = facts.get(e.from) ?? NO_FACTS;
      if (!f.finished && a.kind !== "payment" && !skipped(a, f)) out.add(e.from);
      stack.push(e.from);
    }
  }
  return out;
}

const skipped = (a: PlanActivityInput, f: ActivityFacts) => a.applies === "no" || f.notApplicable;

const pick = (d: Duration, v: Variant) => (v === "min" ? d.min : v === "max" ? d.max : d.likely);

/* ----------------------------------------------------------------- sailings */

/** The first departure whose cutoff the goods make (`ready`), optionally strictly after `after`. */
function firstDeparture(lane: SailingLane, ready: IsoDay, after?: IsoDay): SailingChoice | null {
  let earliest = addDays(ready, lane.cutoffDays);
  if (after && addDays(after, 1) > earliest) earliest = addDays(after, 1);
  const found = (lane.departures ?? []).filter((d) => d >= earliest);
  if (lane.weekly) {
    const { from, every } = lane.weekly;
    const k = Math.max(0, Math.ceil(daysBetween(earliest, from) / every));
    found.push(addDays(from, k * every));
  }
  const etd = found.sort()[0];
  return etd ? { etd, cutoff: addDays(etd, -lane.cutoffDays) } : null;
}

/** The last departure on or before `latest`. A booked sailing counts, with its own cutoff. */
function lastDeparture(lane: SailingLane, latest: IsoDay, booked?: PlanFact): SailingChoice | null {
  const found = (lane.departures ?? []).filter((d) => d <= latest);
  if (lane.weekly) {
    const { from, every } = lane.weekly;
    const k = Math.floor(daysBetween(latest, from) / every);
    if (k >= 0) found.push(addDays(from, k * every));
  }
  if (booked?.on && booked.on <= latest) found.push(booked.on);
  const etd = found.sort().at(-1);
  if (!etd) return null;
  const cutoff = booked?.on === etd && booked.cutoff ? booked.cutoff : addDays(etd, -lane.cutoffDays);
  return { etd, cutoff };
}

function chooseSailing(lane: SailingLane, ready: IsoDay | null, booked?: PlanFact): SailingResult | null {
  if (booked?.on) {
    const cutoff = booked.cutoff ?? addDays(booked.on, -lane.cutoffDays);
    if (ready == null || ready <= cutoff) return { etd: booked.on, cutoff, booked: true, rebooked: false };
    const next = firstDeparture(lane, ready, booked.on);
    return next ? { ...next, booked: false, rebooked: true } : null;
  }
  if (ready == null) return null;
  const next = firstDeparture(lane, ready);
  return next ? { ...next, booked: false, rebooked: false } : null;
}

/* ------------------------------------------------------------------ passes */

/**
 * Forward pass. `overrides` forces an activity's finish (for what-ifs); a forced finish is not moved to
 * `asOf`. Problems are collected only when a list is passed.
 */
function forward(ctx: Context, variant: Variant, overrides: ReadonlyMap<string, IsoDay>, problems?: string[]) {
  const { input, graph, facts, unobserved } = ctx;
  const out = new Map<string, Forward>();

  for (const a of graph.order) {
    const f = facts.get(a.id) ?? NO_FACTS;
    const preds = graph.preds.get(a.id)!;
    let es: IsoDay | null = null;
    let driver: string | null = null;
    let assumptions: string[] = [];
    if (!preds.length) {
      es = input.startOn;
      if (input.startAssumptionId) assumptions = [input.startAssumptionId];
    }
    for (const e of preds) {
      const p = out.get(e.from)!;
      const base = e.type === "SS" ? p.es : p.ef;
      if (base == null) continue;
      const t = addDays(base, e.lag);
      if (es == null || t > es) {
        es = t;
        driver = e.from;
        assumptions = p.assumptions;
      }
    }

    const node: Forward = {
      es,
      ef: null,
      expectedBy: null,
      state: "not_started",
      driver,
      durationBasis: a.duration.basis,
      sailing: null,
      assumptions,
    };

    if (skipped(a, f)) {
      out.set(a.id, { ...node, ef: es, state: "not_applicable" });
      continue;
    }
    if (unobserved.has(a.id)) {
      out.set(a.id, { ...node, es: null, driver: null, state: "unobserved", durationBasis: "actual", assumptions: [] });
      continue;
    }
    if (f.finished) {
      const ef = f.finished.on;
      const start = f.started?.on ?? (ef && es && es > ef ? ef : ef ? es : null);
      out.set(a.id, { ...node, es: start, ef, state: "done", durationBasis: "actual", assumptions: [] });
      continue;
    }

    // Open: started evidence beats the model's start.
    if (f.started?.on) {
      node.es = f.started.on;
      node.driver = null;
      node.assumptions = [];
    }
    const forced = overrides.get(a.id);
    let ef: IsoDay | null = null;
    if (forced) {
      ef = forced;
    } else if (f.forecast?.on) {
      ef = f.forecast.on;
      node.durationBasis = "stated";
      node.assumptions = [];
    } else if (a.kind === "sailing") {
      const lane = graph.lanes.get(a.lane!)!;
      node.sailing = chooseSailing(lane, node.es, f.booked);
      ef = node.sailing?.etd ?? null;
      if (!node.sailing && node.es) problems?.push(`No sailing on lane ${lane.id} for goods ready ${node.es}`);
    } else if (node.es) {
      ef = addDays(node.es, pick(a.duration, variant));
      if (a.duration.assumptionId) node.assumptions = [...node.assumptions, a.duration.assumptionId];
    }

    node.expectedBy = ef;
    if (forced) {
      node.ef = forced;
      node.state = node.es != null && node.es <= input.asOf ? "in_progress" : "not_started";
    } else if (ef == null && node.es == null) {
      // Every predecessor is done but undated: it may already be due. Ask.
      node.ef = input.asOf;
      node.state = "unconfirmed";
    } else if (ef == null) {
      node.state = "not_started";
    } else if (ef < input.asOf) {
      node.ef = input.asOf;
      node.state = "unconfirmed";
    } else {
      node.ef = ef;
      node.state = f.started || (node.es != null && node.es <= input.asOf) ? "in_progress" : "not_started";
    }
    out.set(a.id, node);
  }
  return out;
}

/** Backward pass: latest finish and start from the targets, through successors. */
function backward(ctx: Context, problems: string[]) {
  const { graph, facts } = ctx;
  const out = new Map<string, Backward>();

  for (const a of [...graph.order].reverse()) {
    const f = facts.get(a.id) ?? NO_FACTS;
    const dur = skipped(a, f) || a.kind === "sailing" ? 0 : a.duration.likely;
    let lf: IsoDay | null = null;
    let binding: Binding | null = null;
    let assumptions: string[] = [];

    for (const t of graph.targets.get(a.id) ?? []) {
      if (lf == null || t.latestFinish < lf) {
        lf = t.latestFinish;
        binding = { kind: "target", source: t.source, ref: t.ref, ...(t.assumptionId ? { assumptionId: t.assumptionId } : {}) };
        assumptions = t.assumptionId ? [t.assumptionId] : [];
      }
    }
    for (const e of graph.succs.get(a.id)!) {
      const s = out.get(e.to)!;
      if (s.ls == null) continue;
      // FS: finish before the successor's latest start. SS: start before it, so finish `dur` later.
      const bound = addDays(s.ls, e.type === "SS" ? dur - e.lag : -e.lag);
      if (lf == null || bound < lf) {
        lf = bound;
        binding = { kind: "successor", activityId: e.to };
        assumptions = s.assumptions;
      }
    }

    let ls: IsoDay | null = null;
    let lastSafeSailing: SailingChoice | null = null;
    if (lf != null) {
      if (a.kind === "sailing" && !skipped(a, f)) {
        const lane = graph.lanes.get(a.lane!)!;
        lastSafeSailing = lastDeparture(lane, lf, f.booked);
        if (lastSafeSailing) {
          lf = lastSafeSailing.etd;
          ls = lastSafeSailing.cutoff;
        } else {
          ls = addDays(lf, -lane.cutoffDays);
          problems.push(`No sailing on lane ${lane.id} leaves by ${lf}`);
        }
      } else {
        ls = addDays(lf, -dur);
      }
    }
    out.set(a.id, { ls, lf, binding, assumptions, lastSafeSailing });
  }
  return out;
}

/** What slips when `id` finishes on `lateOn` rather than `onTimeOn`. */
function consequence(ctx: Context, id: string, lateOn: IsoDay, onTimeOn: IsoDay): Consequence {
  const late = forward(ctx, "likely", new Map([[id, lateOn]]));
  const onTime = forward(ctx, "likely", new Map([[id, onTimeOn]]));
  const { order, targets } = ctx.graph;

  let sailing: Consequence["sailing"] = null;
  for (const a of order) {
    if (a.kind !== "sailing") continue;
    const from = onTime.get(a.id)!.ef;
    const to = late.get(a.id)!.ef;
    if (from && to && from !== to) {
      sailing = { activityId: a.id, from, to };
      break;
    }
  }
  const commitments = [...targets.values()].flat().flatMap((t) => {
    const forecast = late.get(t.activityId)!.ef;
    return forecast && forecast > t.latestFinish
      ? [{ activityId: t.activityId, target: t.latestFinish, forecast, lateDays: daysBetween(forecast, t.latestFinish) }]
      : [];
  });
  const cash = order
    .filter((a) => a.kind === "payment")
    .flatMap((a) => {
      const from = onTime.get(a.id)!.ef;
      const to = late.get(a.id)!.ef;
      return from && to && from !== to ? [{ activityId: a.id, from, to, days: daysBetween(to, from) }] : [];
    });
  return { activityId: id, onTimeOn, lateOn, sailing, commitments, cash };
}
