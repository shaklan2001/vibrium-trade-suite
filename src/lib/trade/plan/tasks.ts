/**
 * What to do, from one computed plan: one list, earliest first. Each task has an owner, the day to act,
 * the closure test and, where a date is at stake, what slips if nobody acts (a computed what-if).
 *
 *   plan_breach       the forecast finish is past the last safe date. Raised once, on the first activity
 *                     in the chain: the ones after it are late because of it.
 *   expected_missing  the forecast finish has passed and nothing confirms it. Ask; silence is not a delay.
 *   escalate          no confirmation by the intervention date.
 *   check             confirm the finish before the intervention date (also listed while still upcoming).
 *   decide            whether a conditional activity applies is still open.
 *   assumption_due    a question from the assumption register is due.
 *
 * Activities held up by an earlier breach or a missing event get no check of their own: the earlier task
 * covers them.
 */
import { addDays, dayLabel, daysBetween } from "./days";
import type { ActivityResult, Consequence, IsoDay, PlanActivityInput, PlanAssumption, PlanTask, TaskKind } from "./types";

const OPEN = new Set(["in_progress", "not_started", "unconfirmed"]);

const RANK: Record<TaskKind, number> = {
  plan_breach: 0,
  expected_missing: 1,
  escalate: 2,
  decide: 3,
  check: 4,
  assumption_due: 5,
};

const plural = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

export interface TaskArgs {
  asOf: IsoDay;
  activities: ActivityResult[];
  inputs: Map<string, PlanActivityInput>;
  assumptions: PlanAssumption[];
  /** Day a supplier's (or anyone's) stated finish date was learned, per activity. */
  forecastKnownOn: Map<string, IsoDay>;
  consequenceOf: (activityId: string, lateOn: IsoDay, onTimeOn: IsoDay) => Consequence;
}

export function buildTasks(args: TaskArgs): PlanTask[] {
  const { asOf, activities, inputs } = args;
  const byId = new Map(activities.map((r) => [r.id, r]));
  const index = new Map(activities.map((r, i) => [r.id, i]));
  const out: PlanTask[] = [];

  /** Held up by an earlier open activity that is already late or unconfirmed. */
  const heldUp = (r: ActivityResult) => {
    const d = r.driver ? byId.get(r.driver) : undefined;
    return Boolean(d && OPEN.has(d.state) && ((d.slack != null && d.slack < 0) || d.state === "unconfirmed"));
  };

  /** Compare the activity finishing within its last safe date with it finishing after. */
  const whatIf = (r: ActivityResult): Consequence | null => {
    if (!r.lf || !r.ef) return null;
    const onTime = r.ef <= r.lf ? r.ef : r.lf;
    const late = r.ef > r.lf ? r.ef : addDays(r.lf, 1);
    return args.consequenceOf(r.id, late, onTime);
  };

  const add = (kind: TaskKind, r: ActivityResult, actOn: IsoDay, title: string, owner = r.owner) =>
    out.push({
      kind,
      activityId: r.id,
      assumptionId: null,
      owner,
      actOn,
      now: actOn <= asOf,
      title,
      closureTest: inputs.get(r.id)?.completionTest ?? null,
      consequence: kind === "decide" ? null : whatIf(r),
    });

  for (const r of activities) {
    if (!OPEN.has(r.state)) continue;
    const input = inputs.get(r.id)!;

    if (input.applies === "undecided") add("decide", r, r.interveneOn ?? asOf, `Decide whether ${r.label} applies`);

    if (r.state === "unconfirmed") {
      const title = r.expectedBy
        ? `${r.label} was expected by ${dayLabel(r.expectedBy)} and nothing confirms it. Ask for the status`
        : `No evidence of ${r.label} yet. Ask for the status`;
      add("expected_missing", r, asOf, title);
      continue;
    }

    if (r.slack != null && r.slack < 0 && !heldUp(r)) {
      // A stated date that breaks the plan needed action the day it was learned.
      const known = r.durationBasis === "stated" ? args.forecastKnownOn.get(r.id) : undefined;
      const actOn = known && known < asOf ? known : asOf;
      add(
        "plan_breach",
        r,
        actOn,
        `${r.label} is forecast for ${dayLabel(r.ef!)}, ${plural(-r.slack)} after its last safe date (${dayLabel(r.lf!)})`,
      );
      continue;
    }

    if (r.confirmed || heldUp(r)) continue;

    if (r.interveneOn && asOf >= r.interveneOn) {
      add(
        "escalate",
        r,
        r.interveneOn,
        `${r.label}: no confirmation by the ${dayLabel(r.interveneOn)} review. Escalate`,
        input.escalateTo ?? r.owner,
      );
    } else if (r.nextCheckOn) {
      const title = r.lf
        ? `Confirm ${r.label} finishes by ${dayLabel(r.lf)}`
        : `Confirm ${r.label} (expected ${dayLabel(r.ef!)})`;
      add("check", r, r.nextCheckOn, title);
    }
  }

  for (const a of args.assumptions) {
    if (a.status !== "open") continue;
    out.push({
      kind: "assumption_due",
      activityId: null,
      assumptionId: a.id,
      owner: a.owner,
      actOn: a.clarifyBy,
      now: a.clarifyBy <= asOf,
      title: a.question,
      closureTest: null,
      consequence: null,
    });
  }

  const at = (t: PlanTask) => (t.activityId ? index.get(t.activityId)! : activities.length);
  return out.sort((a, b) => daysBetween(a.actOn, b.actOn) || RANK[a.kind] - RANK[b.kind] || at(a) - at(b));
}
