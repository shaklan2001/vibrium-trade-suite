/**
 * Order plan engine, checked against the client's worked example (SNSPL_Order_to_Cash_Design.pdf §4 and
 * SNSPL_Order_Planner_Demo.html, 27 Dec 2026): an order received 5 Jan 2026, delivery promised by 20 Feb,
 * weekly sailings from 28 Jan with a cutoff two days before, 20 days at sea, 2 days to deliver, balance
 * 30 days after the on-board B/L, 3 days to match the cash.
 *   npx tsx scripts/test-order-plan.ts
 */
import assert from "node:assert/strict";
import { addDays } from "../src/lib/trade/plan/days";
import { computePlan } from "../src/lib/trade/plan/engine";
import type {
  ActivityResult,
  PlanActivityInput,
  PlanEdge,
  PlanFact,
  PlanInput,
  PlanResult,
} from "../src/lib/trade/plan/types";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

/** Day n of January 2026, as the demo counts: J(5) = 5 Jan, J(51) = 20 Feb. */
const J = (n: number) => addDays("2025-12-31", n);

/* ---------------------------------------------------------------- fixture */

function act(
  id: string,
  label: string,
  kind: PlanActivityInput["kind"],
  days: number,
  more: Partial<PlanActivityInput> = {},
): PlanActivityInput {
  return {
    id,
    code: id,
    label,
    kind,
    duration: { min: days, likely: days, max: days, basis: "estimate" },
    owner: "Order owner",
    ...more,
  };
}

interface Options {
  /** The demo's "a new Route A check adds three days". */
  routeCheck?: boolean;
  /** Food: tests and certificates before the port. */
  food?: boolean;
  production?: Partial<PlanActivityInput["duration"]>;
}

function order(opts: Options = {}): Omit<PlanInput, "asOf" | "facts"> {
  const activities: PlanActivityInput[] = [
    act("buyer_po", "Buyer order", "milestone", 0),
    act("route_review", "Route review", "gate", 1),
    act("factory_po", "Supplier order", "task", 1),
    act("booking", "Booking", "task", 1, { owner: "Logistics" }),
    act("buyer_advance", "Buyer advance", "payment", 0, {
      owner: "Finance",
      money: { entity: "GLOBAL_PRAISE", leg: "buyer_advance", payer: "Buyer", payee: "Global Praise", currency: "USD", amount: 30_000 },
    }),
    act("approvals", "Sample and artwork approvals", "task", 2),
    act("release", "Release to manufacture", "gate", 0),
    act("production", "Factory ready", "task", 10, {
      recoveryDays: 2,
      escalateTo: "Sourcing lead",
      completionTest: "Lot and quantity confirmed by the factory",
      duration: { min: 10, likely: 10, max: 10, basis: "estimate", ...opts.production },
    }),
    act("inspection", "Quality inspection", "task", 2, { owner: "Quality", recoveryDays: 1 }),
    act("lab_test", "Tests and documents", "task", 2, { owner: "QA", recoveryDays: 1, applies: opts.food === false ? "no" : "yes" }),
    ...(opts.routeCheck ? [act("route_check", "Extra route check", "task", 3, { owner: "Route reviewer" })] : []),
    act("ready_at_port", "Ready at port", "task", 2, { owner: "Logistics", recoveryDays: 1 }),
    act("departure", "Sailing", "sailing", 0, { owner: "Logistics", lane: "route-a" }),
    act("arrived", "Arrival", "wait", 20, { owner: "Logistics" }),
    act("delivery", "Delivery", "task", 2, { owner: "Logistics" }),
    act("buyer_balance", "Balance due", "payment", 0, {
      owner: "Finance",
      settledBy: "cash_matched",
      money: { entity: "GLOBAL_PRAISE", leg: "buyer_balance", payer: "Buyer", payee: "Global Praise", currency: "USD", amount: 70_000 },
    }),
    act("cash_matched", "Cash matched", "payment", 3, { owner: "Finance" }),
  ];
  const edges: PlanEdge[] = [
    { from: "buyer_po", to: "route_review" },
    { from: "route_review", to: "factory_po" },
    { from: "route_review", to: "booking" },
    { from: "factory_po", to: "buyer_advance", lag: 1 },
    { from: "factory_po", to: "approvals" },
    { from: "approvals", to: "release" },
    { from: "buyer_advance", to: "release" },
    { from: "release", to: "production" },
    { from: "production", to: "inspection" },
    { from: "inspection", to: "lab_test" },
    ...(opts.routeCheck
      ? [
          { from: "lab_test", to: "route_check" },
          { from: "route_check", to: "ready_at_port" },
        ]
      : [{ from: "lab_test", to: "ready_at_port" }]),
    { from: "ready_at_port", to: "departure" },
    { from: "booking", to: "departure" },
    { from: "departure", to: "arrived" },
    { from: "arrived", to: "delivery" },
    { from: "departure", to: "buyer_balance", lag: 30 },
    { from: "buyer_balance", to: "cash_matched" },
  ];
  return {
    startOn: J(5),
    activities,
    edges,
    lanes: [{ id: "route-a", cutoffDays: 2, weekly: { from: J(28), every: 7 } }],
    targets: [{ activityId: "delivery", latestFinish: J(51), source: "commitment", ref: "Buyer PO: delivery by 20 Feb" }],
  };
}

const fact = (activityId: string, kind: PlanFact["kind"], on: string | null, knownAt: string, more: Partial<PlanFact> = {}): PlanFact => ({
  activityId,
  kind,
  on,
  knownAt,
  ...more,
});

/** Everything up to release happened on plan; production started 9 Jan. */
const onPlanTo15Jan: PlanFact[] = [
  fact("buyer_po", "finished", J(5), J(5)),
  fact("route_review", "finished", J(6), J(6)),
  fact("factory_po", "finished", J(7), J(7)),
  fact("booking", "finished", J(7), J(7)),
  fact("buyer_advance", "finished", J(8), J(8)),
  fact("approvals", "finished", J(9), J(9)),
  fact("release", "finished", J(9), J(9)),
  fact("production", "started", J(9), J(9)),
];

const plan = (asOf: string, facts: PlanFact[], opts: Options = {}) => computePlan({ ...order(opts), asOf, facts });
const get = (r: PlanResult, id: string): ActivityResult => {
  const a = r.activities.find((x) => x.id === id);
  assert.ok(a, `no activity ${id}`);
  return a;
};
const efs = (r: PlanResult, ids: string[]) => Object.fromEntries(ids.map((id) => [id, get(r, id).ef]));
const nowTasks = (r: PlanResult) => r.tasks.filter((t) => t.now);

const CHAIN = ["production", "inspection", "lab_test", "ready_at_port", "departure", "arrived", "delivery", "buyer_balance", "cash_matched"];

/* ------------------------------------------------------- the client's case */

console.log("Client's worked example");

const baseline = plan(J(5), [fact("buyer_po", "finished", J(5), J(5))]);

test("original plan: forward dates match the client's table", () => {
  assert.deepEqual(efs(baseline, ["buyer_po", "route_review", "factory_po", "booking", "buyer_advance", "release", ...CHAIN]), {
    buyer_po: J(5),
    route_review: J(6),
    factory_po: J(7),
    booking: J(7),
    buyer_advance: J(8),
    release: J(9),
    production: J(19),
    inspection: J(21),
    lab_test: J(23),
    ready_at_port: J(25),
    departure: J(28),
    arrived: J(48), // 17 Feb
    delivery: J(50), // 19 Feb
    buyer_balance: J(58), // 27 Feb
    cash_matched: J(61), // 2 Mar
  });
  assert.deepEqual(get(baseline, "departure").sailing, { etd: J(28), cutoff: J(26), booked: false, rebooked: false });
});

test("original plan: factory must finish by 20 Jan, act by 18 Jan", () => {
  const p = get(baseline, "production");
  assert.equal(p.lf, J(20));
  assert.equal(p.interveneOn, J(18));
  assert.equal(p.slack, 1);
  assert.deepEqual(get(baseline, "ready_at_port").binding, { kind: "successor", activityId: "departure" });
  assert.equal(get(baseline, "ready_at_port").lf, J(26), "goods at port by the 26 Jan cutoff");
  assert.equal(get(baseline, "departure").lf, J(28), "28 Jan is the last sailing that arrives in time");
  assert.deepEqual(get(baseline, "departure").lastSafeSailing, { etd: J(28), cutoff: J(26) });
  assert.equal(get(baseline, "delivery").lf, J(51));
  assert.deepEqual(get(baseline, "delivery").binding, { kind: "target", source: "commitment", ref: "Buyer PO: delivery by 20 Feb" });
  assert.equal(get(baseline, "buyer_balance").lf, null, "money has no latest date of its own");
});

test("original plan: nothing to do yet, the factory check falls on 18 Jan", () => {
  assert.equal(baseline.tasks.filter((t) => t.kind === "plan_breach").length, 0);
  const check = baseline.tasks.find((t) => t.activityId === "production");
  assert.equal(check?.kind, "check");
  assert.equal(check?.actOn, J(18));
  assert.equal(check?.now, false);
  assert.equal(check?.title, "Confirm Factory ready finishes by 20 Jan");
  assert.equal(check?.closureTest, "Lot and quantity confirmed by the factory");
  assert.deepEqual(baseline.summary.commitments, [
    { activityId: "delivery", target: J(51), source: "commitment", assumed: false, forecast: J(50), lateDays: 0 },
  ]);
  assert.equal(baseline.summary.minSlack, 0);
  assert.deepEqual(
    baseline.cash.map((c) => [c.leg, c.dueOn, c.matchedOn]),
    [
      ["buyer_advance", J(8), null],
      ["buyer_balance", J(58), J(61)],
    ],
  );
});

const delayed = plan(J(15), [...onPlanTo15Jan, fact("production", "reported_forecast", J(21), J(15), { source: "mail" })]);

test("factory says on 15 Jan it will finish 21 Jan: the sailing, delivery and cash dates move", () => {
  assert.deepEqual(efs(delayed, CHAIN), {
    production: J(21),
    inspection: J(23),
    lab_test: J(25),
    ready_at_port: J(27),
    departure: J(35), // 4 Feb: missed the 26 Jan cutoff
    arrived: J(55),
    delivery: J(57), // 26 Feb, 6 days late
    buyer_balance: J(65), // 6 Mar
    cash_matched: J(68), // 9 Mar, 7 days later
  });
  assert.equal(get(delayed, "production").durationBasis, "stated");
  assert.equal(get(delayed, "production").slack, -1);
  assert.deepEqual(delayed.summary.commitments[0], {
    activityId: "delivery",
    target: J(51),
    source: "commitment",
    assumed: false,
    forecast: J(57),
    lateDays: 6,
  });
});

test("factory says on 15 Jan it will finish 21 Jan: act on the 15th, once, on the factory", () => {
  const breaches = delayed.tasks.filter((t) => t.kind === "plan_breach");
  assert.equal(breaches.length, 1, "later activities are late because of production: one task");
  const t = breaches[0];
  assert.equal(t.activityId, "production");
  assert.equal(t.actOn, J(15));
  assert.equal(t.now, true);
  assert.equal(t.title, "Factory ready is forecast for 21 Jan, 1 day after its last safe date (20 Jan)");
  assert.deepEqual(t.consequence, {
    activityId: "production",
    onTimeOn: J(20),
    lateOn: J(21),
    sailing: { activityId: "departure", from: J(28), to: J(35) },
    commitments: [{ activityId: "delivery", target: J(51), forecast: J(57), lateDays: 6 }],
    cash: [
      { activityId: "buyer_balance", from: J(58), to: J(65), days: 7 },
      { activityId: "cash_matched", from: J(61), to: J(68), days: 7 },
    ],
  });
  assert.deepEqual(nowTasks(delayed).map((x) => x.kind), ["plan_breach"]);
});

test("a breach learned on 15 Jan still says act on 15 Jan when the plan is read on the 17th", () => {
  const later = plan(J(17), [...onPlanTo15Jan, fact("production", "reported_forecast", J(21), J(15))]);
  assert.equal(later.tasks.find((t) => t.kind === "plan_breach")?.actOn, J(15));
});

test("no advance knowledge: a plan for 5 Jan ignores what was learned on 15 Jan", () => {
  const blind = plan(J(5), [fact("buyer_po", "finished", J(5), J(5)), fact("production", "reported_forecast", J(21), J(15))]);
  assert.deepEqual(blind, baseline);
});

test("silence at the 18 Jan review: escalate, but record no delay", () => {
  const silent = plan(J(18), onPlanTo15Jan);
  const p = get(silent, "production");
  assert.equal(p.state, "in_progress");
  assert.equal(p.ef, J(19), "the forecast does not move on silence alone");
  assert.equal(get(silent, "delivery").ef, J(50));
  const now = nowTasks(silent);
  assert.equal(now.length, 1);
  assert.equal(now[0].kind, "escalate");
  assert.equal(now[0].owner, "Sourcing lead");
  assert.equal(now[0].actOn, J(18));
  assert.equal(now[0].title, "Factory ready: no confirmation by the 18 Jan review. Escalate");
  assert.equal(now[0].consequence?.sailing?.to, J(35), "says what a missed date would cost");
});

test("a confirmation before the review closes the check", () => {
  const confirmed = plan(J(18), [...onPlanTo15Jan, fact("production", "reported_forecast", J(19), J(15))]);
  assert.equal(get(confirmed, "production").confirmed, true);
  assert.equal(nowTasks(confirmed).length, 0);
});

test("still silent after the expected finish: the forecast moves to today and someone asks", () => {
  const overdue = plan(J(21), onPlanTo15Jan);
  const p = get(overdue, "production");
  assert.equal(p.state, "unconfirmed");
  assert.equal(p.expectedBy, J(19));
  assert.equal(p.ef, J(21));
  assert.equal(get(overdue, "departure").ef, J(35));
  const now = nowTasks(overdue);
  assert.deepEqual(now.map((t) => [t.kind, t.activityId]), [["expected_missing", "production"]]);
  assert.equal(now[0].title, "Factory ready was expected by 19 Jan and nothing confirms it. Ask for the status");
});

test("a route rule adding 3 days, known 16 Jan: limit 17 Jan, intervention 15 Jan already passed, act now", () => {
  const rule = plan(J(16), onPlanTo15Jan, { routeCheck: true });
  const p = get(rule, "production");
  assert.equal(p.lf, J(17));
  assert.equal(p.interveneOn, J(15));
  assert.equal(p.slack, -2);
  const breach = rule.tasks.find((t) => t.kind === "plan_breach");
  assert.equal(breach?.activityId, "production");
  assert.equal(breach?.actOn, J(16));
  assert.equal(get(rule, "delivery").ef, J(57));
});

/* ------------------------------------------- the client's demo as an oracle */

console.log("Client's demo, every slider position");

/** The planning formula from SNSPL_Order_Planner_Demo.html (`plan(d, c)`), in January day numbers. */
function demo(d: number, clause: boolean) {
  const extra = clause ? 3 : 0;
  const ready = 19 + d;
  const port = ready + 6 + extra;
  const sail = 28 + 7 * Math.max(0, Math.ceil((port - 26) / 7));
  return { ready, port, sail, limit: 20 - extra, intervene: 18 - extra, deliver: sail + 22, cash: sail + 33 };
}

test("factory delay 0–10 days, with and without the route rule, matches the demo", () => {
  for (const clause of [false, true]) {
    for (let d = 0; d <= 10; d++) {
      const want = demo(d, clause);
      const r = plan(J(15), [...onPlanTo15Jan, fact("production", "reported_forecast", J(19 + d), J(15))], { routeCheck: clause });
      const got = {
        ready: get(r, "production").ef,
        port: get(r, "ready_at_port").ef,
        sail: get(r, "departure").ef,
        limit: get(r, "production").lf,
        intervene: get(r, "production").interveneOn,
        deliver: get(r, "delivery").ef,
        cash: get(r, "cash_matched").ef,
      };
      const expected = Object.fromEntries(Object.entries(want).map(([k, n]) => [k, J(n)]));
      assert.deepEqual(got, expected, `delay ${d}, route rule ${clause}`);
    }
  }
});

/* --------------------------------------------------------------- the rest */

console.log("Engine rules");

test("a booked sailing is kept while the goods make its cutoff, and rebooked when they miss it", () => {
  const booked = fact("departure", "booked", J(28), J(7), { cutoff: J(26) });
  const kept = plan(J(10), [...onPlanTo15Jan.slice(0, 7), booked]);
  assert.deepEqual(get(kept, "departure").sailing, { etd: J(28), cutoff: J(26), booked: true, rebooked: false });
  const missed = plan(J(15), [...onPlanTo15Jan, booked, fact("production", "reported_forecast", J(21), J(15))]);
  assert.deepEqual(get(missed, "departure").sailing, { etd: J(35), cutoff: J(33), booked: false, rebooked: true });
});

test("an order first seen mid-way: earlier steps are unobserved, money is not assumed paid", () => {
  const mid = plan(J(22), [fact("inspection", "finished", J(21), J(22)), fact("booking", "finished", null, J(22))]);
  for (const id of ["buyer_po", "route_review", "factory_po", "approvals", "release", "production"]) {
    const a = get(mid, id);
    assert.equal(a.state, "unobserved", id);
    assert.equal(a.ef, null, id);
    assert.equal(a.slack, null, id);
  }
  assert.equal(get(mid, "booking").state, "done");
  const advance = get(mid, "buyer_advance");
  assert.equal(advance.state, "unconfirmed");
  assert.equal(advance.expectedBy, null);
  assert.deepEqual(
    nowTasks(mid).map((t) => [t.kind, t.activityId, t.title]),
    [["expected_missing", "buyer_advance", "No evidence of Buyer advance yet. Ask for the status"]],
  );
  assert.deepEqual(efs(mid, ["lab_test", "ready_at_port", "departure", "delivery"]), {
    lab_test: J(23),
    ready_at_port: J(25),
    departure: J(28),
    delivery: J(50),
  });
});

test("not food: the lab test passes its dates through and the factory gets two more days", () => {
  const r = plan(J(5), [fact("buyer_po", "finished", J(5), J(5))], { food: false });
  const lab = get(r, "lab_test");
  assert.equal(lab.state, "not_applicable");
  assert.equal(lab.slack, null);
  assert.equal(get(r, "ready_at_port").ef, J(23));
  assert.equal(get(r, "departure").ef, J(28));
  assert.equal(get(r, "production").lf, J(22));
  assert.equal(get(r, "production").interveneOn, J(20));
});

test("ranges: a 8–14 day factory spans the 28 Jan and 4 Feb sailings", () => {
  const r = plan(J(5), [fact("buyer_po", "finished", J(5), J(5))], { production: { min: 8, max: 14 } });
  const d = get(r, "delivery");
  assert.deepEqual([d.efMin, d.ef, d.efMax], [J(50), J(50), J(57)]);
});

test("assumed dates say so, and their questions fall due", () => {
  const input: PlanInput = {
    ...order({ production: { basis: "assumption", assumptionId: "A2" } }),
    asOf: J(5),
    facts: [fact("buyer_po", "finished", J(5), J(5))],
    targets: [{ activityId: "delivery", latestFinish: J(51), source: "assumption", ref: "Assumed 20 Feb", assumptionId: "A1" }],
    assumptions: [
      { id: "A1", input: "deliver_by", owner: "Order owner", clarifyBy: J(8), question: "Which delivery date did the buyer agree?", status: "open" },
      { id: "A2", input: "lead_time:production", owner: "Sourcing lead", clarifyBy: J(7), question: "How long will the factory take?", status: "open" },
      { id: "A3", input: "pod", owner: "Logistics", clarifyBy: J(6), question: "Which port?", status: "answered" },
    ],
  };
  const r = computePlan(input);
  assert.deepEqual(get(r, "delivery").binding, { kind: "target", source: "assumption", ref: "Assumed 20 Feb", assumptionId: "A1" });
  assert.deepEqual(get(r, "production").lfAssumptions, ["A1"]);
  assert.deepEqual(get(r, "delivery").efAssumptions, ["A2"]);
  assert.deepEqual(get(r, "inspection").efAssumptions, ["A2"]);
  assert.deepEqual(get(r, "route_review").efAssumptions, []);
  assert.equal(r.summary.commitments[0].assumed, true);
  const due = r.tasks.filter((t) => t.kind === "assumption_due");
  assert.deepEqual(due.map((t) => [t.assumptionId, t.actOn]), [["A2", J(7)], ["A1", J(8)]]);
});

test("an undecided check is planned as if it applies, and asks for a decision", () => {
  const input = { ...order(), asOf: J(5), facts: [fact("buyer_po", "finished", J(5), J(5))] };
  input.activities = input.activities.map((a) => (a.id === "lab_test" ? { ...a, applies: "undecided" as const } : a));
  const r = computePlan(input);
  assert.equal(get(r, "ready_at_port").ef, J(25));
  const decide = r.tasks.find((t) => t.kind === "decide");
  assert.equal(decide?.activityId, "lab_test");
  assert.equal(decide?.actOn, J(23), "before its intervention date");
});

test("start-to-start edges", () => {
  const r = computePlan({
    asOf: J(1),
    startOn: J(1),
    activities: [act("a", "A", "task", 5), act("b", "B", "task", 3)],
    edges: [{ from: "a", to: "b", type: "SS", lag: 2 }],
    targets: [{ activityId: "b", latestFinish: J(10), source: "commitment", ref: "test" }],
  });
  assert.deepEqual([get(r, "b").es, get(r, "b").ef], [J(3), J(6)]);
  assert.deepEqual([get(r, "a").ls, get(r, "a").lf], [J(5), J(10)]);
});

test("bad input is refused", () => {
  const base = { ...order(), asOf: J(5) };
  assert.throws(() => computePlan({ ...base, edges: [...base.edges, { from: "delivery", to: "buyer_po" }] }), /loop/);
  assert.throws(() => computePlan({ ...base, edges: [{ from: "nope", to: "buyer_po" }] }), /unknown activity: nope/);
  assert.throws(() => computePlan({ ...base, lanes: [] }), /needs a known lane/);
  assert.throws(() => computePlan({ ...base, asOf: "2026-02-30" }), /asOf is not a date/);
  assert.throws(() => computePlan({ ...base, facts: [fact("production", "started", "9 Jan", J(9))] }), /bad date/);
  assert.throws(
    () => computePlan({ ...base, activities: [...base.activities, act("buyer_po", "Again", "milestone", 0)] }),
    /appears twice/,
  );
});

test("the same input always gives the same plan", () => {
  assert.deepEqual(plan(J(15), onPlanTo15Jan), plan(J(15), onPlanTo15Jan));
});

console.log(`\n${passed} passed`);
