"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  CirclePlus,
  Paperclip,
  Search,
  ScrollText,
  Sparkles,
  UserCheck,
} from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/primitives";
import { PaginationBar } from "@/components/ui/pagination";
import { compactUsd } from "@/lib/trade/dealDisplay";
import { shortDealHref } from "@/lib/trade/dealLink";
import { openCopilot, rememberAuthor, storedAuthor } from "@/lib/trade/dealUpdateEvents";
import { ownerByDeal, usePeopleMap } from "@/components/ops/people-map";
import {
  STAGE_DEPT,
  STAGE_IO,
  STEP_POLICIES,
  policyByCode,
  rulesFor,
  stepKeyOf,
  stepOwner,
  type RuleState,
  type StepOwner,
  type StepRule,
  type StepStatus,
  type TeamPerson,
} from "@/lib/trade/orderSteps";
import { saveOrderStep, useOrderSteps, useTeamMail } from "@/lib/trade/useOrderSteps";
import type { CommissionEntry } from "@/lib/trade/commissionParse";
import { useCommissionBook } from "@/lib/trade/useCommissionBook";
import { useAgencyCommissionStore } from "@/lib/trade/agencyCommissionStore";
import {
  BONES,
  MARGIN_FLOOR_PCT,
  groupByBuyer,
  type Bone,
  type BuyerGroup,
  type OrderFish,
  type OrderMargin,
} from "@/lib/trade/orderFishbone";
import type { Deal } from "@/types/trade";
import { NextStepCard, JourneyList } from "@/components/ops/order-journey";
import { buildJourney, looksLikeFood, stepOfFishbone, type Journey } from "@/lib/trade/orderJourney";

const PAGE_SIZE = 20;
type Tab = "timeline" | "items" | "value" | "margin";

const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function fd(iso: string | null | undefined, year = false): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.getDate()} ${MO[d.getMonth()]}${year ? ` ${d.getFullYear()}` : ""}`;
}
function money(n: number | undefined | null, currency = "USD"): string {
  if (n === undefined || n === null || !Number.isFinite(n)) return "—";
  return `${currency} ${Math.round(n).toLocaleString("en-US")}`;
}
const isUsd = (c: string) => /^(usd|us\$|\$)$/i.test(c.trim());
const stageName = (o: OrderFish) => (o.current >= BONES.length ? "Closed" : BONES[o.current].label);
const lowMargin = (o: OrderFish) =>
  Boolean(o.margin && !o.margin.missing && o.margin.kind === "trader" && o.margin.pct < MARGIN_FLOOR_PCT);

export function BuyerFishbone({ deals }: { deals: Deal[] }) {
  const [now] = useState(() => Date.now());
  const rates = useAgencyCommissionStore((st) => st.rates);
  const commissionRows = useCommissionBook();
  const stepRecords = useOrderSteps();
  const all = useMemo(() => groupByBuyer(deals, now, rates, commissionRows, stepRecords), [deals, now, rates, commissionRows, stepRecords]);
  const [query, setQuery] = useState("");
  const [onlyAttention, setOnlyAttention] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [openPo, setOpenPo] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [showPolicies, setShowPolicies] = useState(false);
  const [breaching, setBreaching] = useState<string | null>(null);
  // Each order's rule checks, once: the policy table counts them, the filter uses the breaches.
  const checks = useMemo(() => {
    const out = new Map<string, StepRule[]>();
    for (const g of all) for (const o of g.orders) out.set(o.deal.id, o.bones.flatMap((b) => rulesFor(o, b)));
    return out;
  }, [all]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all
      .map((g) => {
        const buyerHit = !q || g.name.toLowerCase().includes(q);
        const orders = g.orders.filter(
          (o) =>
            (!onlyAttention || o.exceptions.length > 0) &&
            (!breaching || Boolean(checks.get(o.deal.id)?.some((r) => r.policy.code === breaching && r.check.state === "breached"))) &&
            (buyerHit || [o.po, o.pi, o.supplier, o.deal.code].some((x) => x && x.toLowerCase().includes(q))),
        );
        return { ...g, orders };
      })
      .filter((g) => g.orders.length > 0);
  }, [all, query, onlyAttention, breaching, checks]);

  const pages = Math.max(1, Math.ceil(groups.length / PAGE_SIZE));
  const safePage = Math.min(page, pages);
  const shown = groups.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const searching = query.trim().length > 0;
  const isExpanded = (g: BuyerGroup) => searching || Boolean(breaching) || expanded.has(g.key);

  const toggleGroup = (key: string) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  const orderCount = groups.reduce((t, g) => t + g.orders.length, 0);
  const attention = groups.reduce((t, g) => t + g.orders.filter((o) => o.exceptions.length).length, 0);

  return (
    <div className="fb">
      <div className="fb-toolbar">
        <label className="fb-search">
          <Search aria-hidden />
          <Input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Search buyer, PO, PI or factory"
            aria-label="Search buyers and orders"
          />
        </label>
        <div className="fb-levels" role="group" aria-label="Outline level">
          <button type="button" onClick={() => setExpanded(new Set())} title="Show buyers only">
            <span aria-hidden>1</span> Buyers
          </button>
          <button type="button" onClick={() => setExpanded(new Set(groups.map((g) => g.key)))} title="Show every order under its buyer">
            <span aria-hidden>2</span> All orders
          </button>
        </div>
        <label className="fb-check">
          <input
            type="checkbox"
            checked={onlyAttention}
            onChange={(e) => {
              setOnlyAttention(e.target.checked);
              setPage(1);
            }}
          />
          Needs attention only
        </label>
        <button type="button" className="fb-pol-btn" aria-expanded={showPolicies} onClick={() => setShowPolicies((x) => !x)}>
          <ScrollText aria-hidden /> Policies
        </button>
        <p className="fb-count">
          {groups.length.toLocaleString()} buyers · {orderCount.toLocaleString()} orders
          {attention ? (
            <>
              {" · "}
              <b className="fb-red">{attention.toLocaleString()} need attention</b>
            </>
          ) : null}
        </p>
      </div>

      <Collapse open={showPolicies}>
        <PolicyTable
          checks={checks}
          picked={breaching}
          onPick={(code) => {
            setBreaching((x) => (x === code ? null : code));
            setPage(1);
          }}
        />
      </Collapse>
      {breaching ? (
        <p className="fb-filter-note">
          Orders that breached <code>{breaching}</code> {policyByCode(breaching)?.rule.toLowerCase()}.{" "}
          <button type="button" className="fb-ask-link" onClick={() => setBreaching(null)}>
            Show all orders
          </button>
        </p>
      ) : null}
      {groups.length === 0 ? (
        <div className="cc-empty">
          <p>{searching || onlyAttention || breaching ? "No orders match these filters." : "No live orders in the last year."}</p>
        </div>
      ) : (
        <div className="fb-grid" aria-label="Orders by buyer">
          {shown.map((g) => {
            const exp = isExpanded(g);
            return (
              <div className="fb-group" key={g.key}>
                <button
                  type="button"
                  className="fb-group-head"
                  onClick={() => toggleGroup(g.key)}
                  aria-expanded={exp}
                  disabled={searching}
                >
                  <span className={`fb-outline${exp ? " is-open" : ""}`} aria-hidden />
                  <span className="fb-gname">
                    <span className="fb-buyer" title={g.name}>{g.name}</span>
                    <span className="fb-gmeta">
                      {g.orders.length} {g.orders.length === 1 ? "order" : "orders"}
                      {g.value ? ` · ${compactUsd(g.value)}` : ""}
                      {g.nextShip ? ` · next ship ${fd(g.nextShip)}` : ""}
                      {g.exceptions ? (
                        <>
                          {" · "}
                          <span className="fb-gflag">{g.exceptions} need attention</span>
                        </>
                      ) : null}
                    </span>
                  </span>
                  <MiniSpines orders={g.orders} hidden={exp} />
                </button>
                <Collapse open={exp}>
                  <div className="fb-list" role="table" aria-label={`Orders for ${g.name}`}>
                    <div className="fb-lrow fb-lhead" role="row">
                      <span role="columnheader" />
                      <span role="columnheader">Order</span>
                      <span role="columnheader">Factory</span>
                      <span role="columnheader">Stage</span>
                      <span role="columnheader">Ships</span>
                      <span role="columnheader" className="n">Value</span>
                      <span role="columnheader" className="n">Margin</span>
                    </div>
                    {g.orders.map((o) => (
                      <PoRow
                        key={o.deal.id}
                        o={o}
                        open={openPo === o.deal.id}
                        onToggle={() => setOpenPo((p) => (p === o.deal.id ? null : o.deal.id))}
                      />
                    ))}
                  </div>
                </Collapse>
              </div>
            );
          })}
        </div>
      )}

      {groups.length > PAGE_SIZE ? (
        <PaginationBar page={safePage} pageSize={PAGE_SIZE} total={groups.length} onPageChange={setPage} />
      ) : null}
    </div>
  );
}

/**
 * Opens and closes its content with a height + fade animation. Content mounts
 * on open and unmounts once the close animation has run, so closed groups
 * cost nothing to render.
 */
function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      // Two frames: mount at 0 height first, then animate to full height.
      const id = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
      return () => cancelAnimationFrame(id);
    }
    setShown(false);
    const t = setTimeout(() => setMounted(false), 280);
    return () => clearTimeout(t);
  }, [open]);
  if (!mounted) return null;
  return (
    <div className={`fb-collapse${shown ? " is-open" : ""}`}>
      <div className="fb-collapse-in">{children}</div>
    </div>
  );
}

/** Collapsed buyer row: one thin progress strip per order, current stage marked. */
function MiniSpines({ orders, hidden }: { orders: OrderFish[]; hidden: boolean }) {
  const list = orders.slice(0, 6);
  return (
    <span className={`fb-minis${hidden ? " is-hidden" : ""}`} aria-hidden>
      {list.map((o) => (
        <Progress key={o.deal.id} o={o} />
      ))}
      {orders.length > list.length ? <span className="fb-more">+{orders.length - list.length}</span> : null}
    </span>
  );
}

function Progress({ o }: { o: OrderFish }) {
  return (
    <span className={`fb-mini${o.exceptions.length ? " is-bad" : ""}`} title={`${o.label}: ${stageName(o)}`}>
      {BONES.map((_, i) => (
        <i key={i} className={i < o.current ? "d" : i === o.current ? "n" : ""} />
      ))}
    </span>
  );
}

/** One order in the buyer's list: a plain row first; opening it shows the four properties. */
function PoRow({ o, open, onToggle }: { o: OrderFish; open: boolean; onToggle: () => void }) {
  const late = o.lateDays > 0;
  const closed = o.current >= BONES.length;
  const m = o.margin;
  const low = lowMargin(o);
  const panelId = `fb-po-${o.deal.id}`;
  return (
    <div className={`fb-po${open ? " is-open" : ""}`} role="rowgroup">
      <button type="button" className="fb-lrow fb-prow" onClick={onToggle} aria-expanded={open} aria-controls={panelId} role="row">
        <ChevronRight className="fb-pchev" aria-hidden />
        <span className="fb-pid" role="cell">
          <b>{o.label}</b>
          {o.po && o.pi ? <span>PI {o.pi}</span> : null}
        </span>
        <span className="fb-pfac" role="cell" title={o.supplier}>
          {o.supplier || <span className="fb-na">Not in the mail</span>}
        </span>
        <span className="fb-pstage" role="cell">
          <Progress o={o} />
          <span className={o.exceptions.length ? "fb-red" : ""}>{stageName(o)}</span>
        </span>
        <span className={`fb-pship${late ? " fb-red" : ""}`} role="cell">
          {closed ? "Shipped" : o.shipDate ? fd(o.shipDate) : <span className="fb-na">Not set</span>}
          {late ? <small>+{o.lateDays} d</small> : null}
        </span>
        <span className="n" role="cell">
          {o.value ? (isUsd(o.currency) ? compactUsd(o.value) : money(o.value, o.currency)) : <span className="fb-na">—</span>}
        </span>
        <span
          className={`n${low || m?.missing ? " fb-red" : ""}${assumed(m) ? " fb-assumed" : ""}`}
          role="cell"
          title={assumed(m) ? "Assumed rate: no commission sheet or invoice for this buyer yet" : undefined}
        >
          {m ? (m.missing ? "Incomplete" : pctText(m.pct)) : <span className="fb-na">—</span>}
        </span>
      </button>
      <Collapse open={open}>
        <div id={panelId}>
          <PoDetail o={o} />
        </div>
      </Collapse>
    </div>
  );
}

/** The order's 13-step journey: where it is, what is next, and when each step is expected. */
function journeyOf(o: OrderFish, lines: { description?: string }[]): Journey {
  return buildJourney({
    current: stepOfFishbone(o),
    orderDate: o.orderDate,
    // Once the order is past booking, its ship date is the day it sailed.
    sailedOn: o.current >= 3 ? o.shipDate : null,
    food: looksLikeFood(o.deal.title, o.supplier, ...lines.map((l) => l.description)),
  });
}

function PoDetail({ o }: { o: OrderFish }) {
  const [tab, setTab] = useState<Tab>("timeline");
  const [openBone, setOpenBone] = useState<number | null>(null);
  // Who handles each stage: computed once, so the next-step card and the stage records agree.
  const team = useTeam();
  const mail = useTeamMail(stepKeyOf(o.deal));
  const owners = useMemo(() => {
    const key = stepKeyOf(o.deal);
    return o.bones.map((b) => {
      // The stage runs from its start to the next stage's start (the last one, to now).
      const from = b.start ? Date.parse(b.start) : NaN;
      const nextStart = o.bones.slice(b.index + 1).find((x) => x.start && Date.parse(x.start) >= from)?.start;
      const to = nextStart ? Date.parse(nextStart) : Date.now() + 86_400_000;
      const history = Number.isFinite(from) && b.state !== "future" ? { mail, from: from - 86_400_000, to } : undefined;
      return stepOwner(b, team.people, team.ownerOf.get(key) || null, history);
    });
  }, [o, team, mail]);
  const lines = (o.deal.po?.lines?.length ? o.deal.po.lines : o.deal.pi?.lines) || [];
  // The order object changes only when its deal does, so it is the one dependency.
  const journey = useMemo(() => journeyOf(o, (o.deal.po?.lines?.length ? o.deal.po.lines : o.deal.pi?.lines) || []), [o]);
  const person = journey.current ? owners[journey.current.def.bone]?.name || null : null;
  const showStep = (bone: number) => {
    setTab("timeline");
    setOpenBone(bone);
    // After the tab renders, bring that stage's record into view.
    setTimeout(() => document.getElementById(`fb-rec-${o.deal.id}-${bone}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 60);
  };
  const qty = lines.reduce((t, l) => t + (l.qty || 0), 0);
  const m = o.margin;
  const low = lowMargin(o);
  const late = o.lateDays > 0;
  const closed = o.current >= BONES.length;
  const emails = (o.deal.sources || []).length;
  return (
    <div className="fb-detail">
      <div className="fb-dhead">
        <p>
          <b>{o.label}</b>
          {o.pi && o.po ? ` · PI ${o.pi}` : ""}
          {o.supplier ? ` · ${o.supplier}` : ""}
          {o.orderDate ? ` · ordered ${fd(o.orderDate, true)}` : ""}
          {o.buyerNote ? <span className="fb-buyer-note">{o.buyerNote}</span> : null}
        </p>
        <div className="fb-dactions">
        <AskCopilot o={o} text={`On ${o.label}: `} className="fb-open fb-ask">
          <span>
            Ask Copilot
            <span className="fb-open-sub">add amounts, dates, updates</span>
          </span>
          <Sparkles aria-hidden />
        </AskCopilot>
        <Link className="fb-open" href={shortDealHref(o.deal)}>
          <span>
            Open order
            <span className="fb-open-sub">
              {emails} {emails === 1 ? "email" : "emails"}, documents, notes
            </span>
          </span>
          <ArrowUpRight aria-hidden />
        </Link>
        </div>
      </div>

      <NextStepCard
        journey={journey}
        person={person}
        issues={o.exceptions}
        actions={
          <>
            {journey.current ? (
              <button type="button" className="fb-step-btn" onClick={() => showStep(journey.current!.def.bone)}>
                <Check aria-hidden /> Record this step
              </button>
            ) : null}
            <AskCopilot o={o} text={`On ${o.label}, ${journey.current ? journey.current.def.label.toLowerCase() : "closing the order"}: `} className="fb-ask-link">
              Ask Copilot about it
            </AskCopilot>
          </>
        }
      />

      <div className="fb-props" role="tablist" aria-label={`${o.label} properties`}>
        <button type="button" role="tab" className="fb-prop" aria-selected={tab === "timeline"} onClick={() => setTab("timeline")}>
          <span className="k">Timeline</span>
          <span className={`v${o.exceptions.some((e) => !e.startsWith("Margin")) ? " fb-red" : ""}`}>{stageName(o)}</span>
          <span className={`s${late ? " fb-red" : ""}`}>
            {closed ? "Shipped" : o.shipDate ? `Ships ${fd(o.shipDate)}${late ? ` · +${o.lateDays} d` : ""}` : "Ship date not set"}
          </span>
        </button>
        <button type="button" role="tab" className="fb-prop" aria-selected={tab === "items"} onClick={() => setTab("items")}>
          <span className="k">Items</span>
          <span className="v">{lines.length ? `${lines.length} ${lines.length === 1 ? "item" : "items"}` : "No lines read"}</span>
          <span className="s">{qty ? `${qty.toLocaleString("en-US")} pcs` : "Quantities not read"}</span>
        </button>
        <button type="button" role="tab" className="fb-prop" aria-selected={tab === "value"} onClick={() => setTab("value")}>
          <span className="k">Value</span>
          <span className="v">{o.value ? money(o.value, o.currency) : "Not read"}</span>
          <span className="s">{o.incoterm || "Incoterm not read"}</span>
        </button>
        <button type="button" role="tab" className="fb-prop" aria-selected={tab === "margin"} onClick={() => setTab("margin")}>
          <span className="k">{m?.kind === "agency" ? "Commission" : "Margin"}</span>
          <span className={`v${low || m?.missing ? " fb-red" : ""}`}>{m ? (m.missing ? "Incomplete" : money(m.amount)) : "Not known"}</span>
          <span className={`s${low || m?.missing ? " fb-red" : ""}`}>
            {m?.missing ? `${m.missing} missing` : m ? `${pctText(m.pct)}${low ? ` · below ${MARGIN_FLOOR_PCT}%` : ""}${m.kind === "agency" ? ` · ${SOURCE_LABEL[m.source || "default"]}` : ""}` : "No PO or PI amounts"}
          </span>
        </button>
      </div>

      <div className="fb-tabpanel" role="tabpanel">
        {tab === "timeline" ? <Timeline o={o} journey={journey} openBone={openBone} setOpenBone={setOpenBone} onPickStep={showStep} owners={owners} /> : null}
        {tab === "items" ? <Items o={o} /> : null}
        {tab === "value" ? <Value o={o} /> : null}
        {tab === "margin" ? <Margin o={o} /> : null}
      </div>
    </div>
  );
}

/* ---------- Policies: every rule and how often it is kept, across the orders shown ---------- */

function PolicyTable({ checks, picked, onPick }: { checks: Map<string, StepRule[]>; picked: string | null; onPick: (code: string) => void }) {
  const rows = useMemo(() => {
    const count = new Map(STEP_POLICIES.map((p) => [p.code, { followed: 0, breached: 0, unchecked: 0 }]));
    for (const list of checks.values()) {
      for (const r of list) {
        const c = count.get(r.policy.code);
        if (c && r.check.state !== "not_due") c[r.check.state] += 1;
      }
    }
    return STEP_POLICIES.map((p) => ({ p, ...count.get(p.code)! }));
  }, [checks]);
  return (
    <div className="fb-pol">
      <p className="fb-pol-lead">Every stage of every order is checked against these rules. Adherence counts only the checks the mail lets us make.</p>
      <div className="fb-pol-table" role="table" aria-label="Policies">
        <div className="fb-pol-row fb-pol-head" role="row">
          <span role="columnheader">Code</span>
          <span role="columnheader">Rule</span>
          <span role="columnheader">Stage</span>
          <span role="columnheader">Owner</span>
          <span role="columnheader" className="n">Followed</span>
          <span role="columnheader" className="n">Breached</span>
          <span role="columnheader" className="n">Can&apos;t check</span>
          <span role="columnheader" className="n">Adherence</span>
        </div>
        {rows.map(({ p, followed, breached, unchecked }) => {
          const checked = followed + breached;
          return (
            <div className={`fb-pol-row${picked === p.code ? " is-picked" : ""}`} role="row" key={p.code}>
              <code role="cell">{p.code}</code>
              <span role="cell">{p.rule}</span>
              <span role="cell">{BONES.find((b) => b.key === p.stage)?.label}</span>
              <span role="cell">{p.owner}</span>
              <span role="cell" className="n">{followed}</span>
              <span role="cell" className="n">
                {breached ? (
                  <button type="button" className="fb-ask-link fb-red" onClick={() => onPick(p.code)} title="Show these orders">
                    {breached}
                  </button>
                ) : (
                  0
                )}
              </span>
              <span role="cell" className="n fb-na">{unchecked}</span>
              <span role="cell" className="n">{checked ? `${Math.round((followed / checked) * 100)}%` : "—"}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- Timeline: the fishbone, then one stage record per step ---------- */

type Team = { people: TeamPerson[]; ownerOf: Map<string, string> };

function useTeam(): Team {
  const { data } = usePeopleMap();
  return useMemo(
    () => ({
      people: (data?.people || []).map((p) => ({ id: p.id, name: p.name, emails: p.emails, kind: p.kind, isActive: p.isActive })),
      ownerOf: ownerByDeal(data),
    }),
    [data],
  );
}

/** Where a step's PO link goes: the email that carried the PO, else the order page. */
function poHref(o: OrderFish): string {
  const poMail = (o.deal.sources || []).find((s) => (s.kind === "po" || s.kind === "pi") && s.mailHref);
  return poMail?.mailHref || shortDealHref(o.deal);
}

function Timeline({
  o,
  journey,
  openBone,
  setOpenBone,
  onPickStep,
  owners,
}: {
  o: OrderFish;
  journey: Journey;
  openBone: number | null;
  setOpenBone: (fn: (x: number | null) => number | null) => void;
  onPickStep: (bone: number) => void;
  owners: (StepOwner | null)[];
}) {
  const rules = useMemo(() => o.bones.map((b) => rulesFor(o, b)), [o]);
  const late = o.lateDays > 0;
  const closed = o.current >= BONES.length;
  const toggle = (i: number) => setOpenBone((x) => (x === i ? null : i));
  return (
    <div>
      <Legend />
      <div className="fb-fishwrap">
        <div className="fb-fish">
          <div className="fb-tail">
            <span className="fb-head-k">Ordered</span>
            <b>{o.orderDate ? fd(o.orderDate) : "—"}</b>
          </div>
          <div className="fb-body">
            <div className="fb-spine" aria-hidden />
            {o.bones.map((b) => (
              <BoneView key={b.def.key} b={b} owner={owners[b.index]} rules={rules[b.index]} open={openBone === b.index} onClick={() => toggle(b.index)} />
            ))}
          </div>
          <div className={`fb-head${late ? " is-late" : ""}${closed ? " is-closed" : ""}${!closed && !o.shipDate ? " is-unset" : ""}`}>
            <span className="fb-head-k">{closed ? "Shipped" : o.shipDate ? "Ships" : "Ship date"}</span>
            <span className="fb-head-v">{closed ? "Done" : o.shipDate ? fd(o.shipDate) : "Not set"}</span>
            {late ? <span className="fb-head-late">+{o.lateDays} d</span> : null}
          </div>
        </div>
      </div>

      <JourneyList journey={journey} onPick={(s) => onPickStep(s.def.bone)} />

      <div className="fb-recs" role="table" aria-label={`Stage records for ${o.label}`}>
        <div className="fb-rec fb-rec-head" role="row">
          <span role="columnheader">Step</span>
          <span role="columnheader">Handled by</span>
          <span role="columnheader">In and out</span>
          <span role="columnheader">Policy</span>
          <span role="columnheader">Evidence</span>
        </div>
        {o.bones.map((b) => (
          <StageRecord key={b.def.key} o={o} b={b} owner={owners[b.index]} rules={rules[b.index]} open={openBone === b.index} onToggle={() => toggle(b.index)} />
        ))}
      </div>
    </div>
  );
}

function Legend() {
  return (
    <ul className="fb-legend" aria-label="Key">
      <li className="fb-hint">Click a stage for its emails</li>
      <li>
        <Paperclip aria-hidden /> Emails found
      </li>
      <li>
        <UserCheck aria-hidden /> Confirmed by hand
      </li>
      <li>
        <CircleDashed aria-hidden /> Inferred: passed, no email shows it
      </li>
      <li className="fb-red">
        <CirclePlus aria-hidden /> Missing: add it
      </li>
      <li>
        <b className="fb-red">12 d</b>&nbsp;vs 10: over standard days
      </li>
    </ul>
  );
}

const firstName = (n: string) => n.split(/\s+/)[0] || n;

function BoneView({ b, owner, rules, open, onClick }: { b: Bone; owner: StepOwner | null; rules: StepRule[]; open: boolean; onClick: () => void }) {
  const top = b.index % 2 === 0;
  const col = b.index + 1;
  const breached = rules.filter((r) => r.check.state === "breached");
  const bad = b.flags.length > 0 || breached.length > 0 || b.evidence === "missing" || (b.state === "now" && b.over);
  const cls = `is-${b.state}${bad ? " is-bad" : ""}${top ? " is-top" : " is-bottom"}`;
  const flag = b.flags[0] || (breached[0] ? `Breached ${breached[0].policy.code}` : null);
  return (
    <>
      <button
        type="button"
        className={`fb-card ${cls}`}
        style={{ gridColumn: col, gridRow: top ? 1 : 5 }}
        onClick={onClick}
        aria-expanded={open}
        data-open={open || undefined}
        title={open ? "Hide this stage's emails" : "Show this stage's emails"}
      >
        <span className="fb-card-t">
          <span className="fb-card-name">{b.def.label}</span>
          <ChevronDown className="fb-caret" aria-hidden />
        </span>
        <span className="fb-card-d">
          {b.state === "future" ? (
            <span>plan {b.def.sla} d</span>
          ) : (
            <>
              {b.start ? <span>{fd(b.start)}</span> : null}
              {b.days !== null ? (
                <span>
                  <b className={b.over ? "fb-red" : ""}>{b.days} d</b>
                  {b.over ? ` vs ${b.def.sla}` : ""}
                </span>
              ) : null}
              <EvidenceMark b={b} />
            </>
          )}
        </span>
        {b.state !== "future" ? <span className="fb-card-o">{owner ? firstName(owner.name) : "No owner"}</span> : null}
        {flag ? <span className="fb-red fb-flag">{flag}</span> : null}
      </button>
      <svg className={`fb-rib ${cls}`} style={{ gridColumn: col, gridRow: top ? 2 : 4 }} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        {top ? <line x1="22" y1="0" x2="50" y2="100" /> : <line x1="50" y1="0" x2="22" y2="100" />}
      </svg>
      <span className={`fb-node ${cls}`} style={{ gridColumn: col, gridRow: 3 }} aria-hidden />
    </>
  );
}

function EvidenceMark({ b }: { b: Bone }) {
  if (b.evidence === "clip")
    return (
      <span className="fb-ev" title={`${b.sources.length} emails`}>
        <Paperclip aria-hidden />
        <b>{b.sources.length}</b>
        <span className="sr-only"> emails</span>
      </span>
    );
  if (b.evidence === "hand")
    return (
      <span className="fb-ev" title={`Confirmed by ${b.confirmed?.by}`}>
        <UserCheck aria-hidden />
        <span className="sr-only">Confirmed by hand</span>
      </span>
    );
  if (b.evidence === "inferred")
    return (
      <span className="fb-ev is-inferred" title="Inferred: no direct evidence">
        <CircleDashed aria-hidden />
        <span className="sr-only">Inferred, no direct evidence</span>
      </span>
    );
  if (b.evidence === "missing")
    return (
      <span className="fb-ev fb-red" title="Missing: add information">
        <CirclePlus aria-hidden />
        <span className="sr-only">Missing information</span>
      </span>
    );
  return null;
}

const RULE_LABEL: Record<RuleState, string> = { followed: "Followed", breached: "Breached", unchecked: "Can't check", not_due: "Not due" };

function StageRecord({
  o,
  b,
  owner,
  rules,
  open,
  onToggle,
}: {
  o: OrderFish;
  b: Bone;
  owner: StepOwner | null;
  rules: StepRule[];
  open: boolean;
  onToggle: () => void;
}) {
  const io = STAGE_IO[b.def.key];
  const sorted = [...b.sources].sort((a, z) => (a.receivedAt || "").localeCompare(z.receivedAt || ""));
  const first = sorted[0];
  const last = sorted.length > 1 ? sorted[sorted.length - 1] : null;
  const ended = b.state === "done" && b.start && b.days !== null ? new Date(Date.parse(b.start) + b.days * 86_400_000).toISOString() : null;
  const bad = b.evidence === "missing" || rules.some((r) => r.check.state === "breached") || b.flags.length > 0;
  return (
    <div id={`fb-rec-${o.deal.id}-${b.index}`} className={`fb-rec-wrap is-${b.state}${bad ? " is-bad" : ""}`}>
      <div className="fb-rec" role="row">
        <span role="cell" className="fb-rec-step">
          <Link className="fb-rec-name" href={poHref(o)} title={`Open ${o.label}`}>
            {b.def.label}
            <ArrowUpRight aria-hidden />
          </Link>
          <span className="fb-rec-sub">
            {STAGE_DEPT[b.def.key]} · {o.label}
          </span>
          <span className="fb-rec-time">
            {b.state === "future" ? (
              <span className="fb-na">Plan {b.def.sla} d</span>
            ) : (
              <>
                {b.start ? fd(b.start) : "Start not known"}
                {ended ? ` – ${fd(ended)}` : b.state === "now" ? " – now" : ""}
                {" · "}
                {b.days !== null ? (
                  <>
                    <b className={b.over ? "fb-red" : ""}>{b.days} d</b> of {b.def.sla}
                  </>
                ) : (
                  `standard ${b.def.sla} d`
                )}
              </>
            )}
          </span>
        </span>

        <span role="cell">
          {b.state === "future" ? (
            <span className="fb-na">{STAGE_DEPT[b.def.key]}</span>
          ) : owner ? (
            <>
              <b>{owner.name}</b>
              <span className="fb-rec-sub">{owner.from === "mail" ? `${owner.desk ? "Shared desk, " : ""}${owner.sent ? "replied on this step" : "written to on this step"}` : "Order owner, no team mail on this step"}</span>
            </>
          ) : (
            <>
              <span className="fb-red">No one assigned</span>
              <AskCopilot o={o} text={`On ${o.label}, ${b.def.label.toLowerCase()} is handled by `}>Assign with Copilot</AskCopilot>
            </>
          )}
        </span>

        <span role="cell" className="fb-rec-io">
          <span>
            <i>In</i> {first ? first.subject || first.label : <span className="fb-na">{io.input}</span>}
          </span>
          <span>
            <i>Out</i> {last ? last.subject || last.label : b.confirmed ? <span>{b.confirmed.note || (b.confirmed.status === "done" ? "Confirmed done" : "Not needed")}</span> : <span className="fb-na">{io.output}</span>}
          </span>
        </span>

        <span role="cell">
          <ul className="fb-rules">
            {rules.map((r) => (
              <li key={r.policy.code} className={`is-${r.check.state}`}>
                <span className="fb-rule-t">
                  <code>{r.policy.code}</code> {r.policy.rule}
                </span>
                <span className="fb-rule-s">
                  <b>{RULE_LABEL[r.check.state]}</b> · {r.check.why}
                </span>
              </li>
            ))}
          </ul>
        </span>

        <span role="cell" className="fb-rec-ev">
          <StepEvidence o={o} b={b} open={open} onToggle={onToggle} />
        </span>
      </div>
      <Collapse open={open}>
        <div className="fb-rec-more">
          <BonePanel o={o} b={b} />
        </div>
      </Collapse>
    </div>
  );
}

/** The step's evidence, and for a step the mail does not show: confirm it in one click or ask Copilot. */
function StepEvidence({ o, b, open, onToggle }: { o: OrderFish; b: Bone; open: boolean; onToggle: () => void }) {
  const [busy, setBusy] = useState(false);
  const [askName, setAskName] = useState<StepStatus | null>(null);
  const [name, setName] = useState("");
  if (b.state === "future") return <span className="fb-na">Not due yet</span>;

  const save = async (status: StepStatus | null, by: string) => {
    setBusy(true);
    try {
      // A passed stage ended when the next one started; the current one is done today.
      const next = o.bones.slice(b.index + 1).find((x) => x.start)?.start;
      const date = (b.state === "done" && next ? next : new Date().toISOString()).slice(0, 10);
      await saveOrderStep({ deal: stepKeyOf(o.deal), stage: b.def.key, status, date, by });
      rememberAuthor(by);
      setAskName(null);
      toast.success(status ? `${b.def.label} on ${o.label}: ${status === "done" ? "marked done" : "marked not needed"}` : "Confirmation taken back");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };
  const confirm = (status: StepStatus) => {
    const by = storedAuthor();
    if (by) void save(status, by);
    else setAskName(status);
  };

  const emails = b.sources.length ? (
    <button type="button" className="fb-ask-link" onClick={onToggle} aria-expanded={open}>
      {b.sources.length} {b.sources.length === 1 ? "email" : "emails"}
    </button>
  ) : null;

  if (b.confirmed && !b.sources.length) {
    return (
      <>
        <span>
          <UserCheck className="fb-ico" aria-hidden /> {b.confirmed.status === "done" ? `Done ${fd(b.confirmed.date)}` : "Not needed"}
        </span>
        <span className="fb-rec-sub">
          Confirmed by {b.confirmed.by} ·{" "}
          <button type="button" className="fb-ask-link" disabled={busy} onClick={() => void save(null, storedAuthor() || b.confirmed!.by)}>
            Undo
          </button>
        </span>
      </>
    );
  }
  if (emails) return emails;

  return (
    <>
      <span className={b.evidence === "missing" ? "fb-red" : "fb-na"}>{b.evidence === "missing" ? "Missing: no email yet" : "Inferred: no email"}</span>
      {askName ? (
        <form
          className="fb-who"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) void save(askName, name.trim());
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" aria-label="Your name" maxLength={80} autoFocus />
          <button type="submit" className="fb-step-btn" disabled={busy || !name.trim()}>
            Save
          </button>
        </form>
      ) : (
        <span className="fb-step-acts">
          <button type="button" className="fb-step-btn" disabled={busy} onClick={() => confirm("done")}>
            <Check aria-hidden /> Mark done
          </button>
          <button type="button" className="fb-ask-link" disabled={busy} onClick={() => confirm("not_needed")}>
            Not needed
          </button>
          <AskCopilot o={o} text={`On ${o.label}, ${b.def.label.toLowerCase()}: `}>Ask Copilot</AskCopilot>
        </span>
      )}
    </>
  );
}

function SourceList({ list, fallbackHref }: { list: Deal["sources"]; fallbackHref: string }) {
  return (
    <ul className="fb-src">
      {[...list].reverse().map((s) => (
        <li key={s.id}>
          <Link href={s.mailHref || fallbackHref}>{s.subject || s.label || "Email"}</Link>
          <span>{[s.from?.replace(/<.*>/, "").trim(), fd(s.receivedAt, true)].filter(Boolean).join(" · ")}</span>
        </li>
      ))}
    </ul>
  );
}

/** Opens Copilot on this order with a sentence to finish; Copilot saves it to the deal. */
function AskCopilot({ o, text, className, children }: { o: OrderFish; text: string; className?: string; children: ReactNode }) {
  return (
    <button
      type="button"
      className={className || "fb-ask-link"}
      onClick={(e) => {
        e.stopPropagation();
        openCopilot({ dealId: o.deal.id, prefill: text });
      }}
    >
      {children}
    </button>
  );
}

function BonePanel({ o, b }: { o: OrderFish; b: Bone }) {
  const href = shortDealHref(o.deal);
  return (
    <div>
      {b.flags.length ? (
        <ul className="fb-flags">
          {b.flags.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      ) : null}
      {b.sources.length ? <SourceList list={b.sources} fallbackHref={href} /> : <p className="fb-note">No emails on this step.</p>}
      {b.index === 0 && o.preOrder.length ? (
        <>
          <h4 className="fb-h4">Before the order: enquiry, quote, sample, artwork</h4>
          <SourceList list={o.preOrder} fallbackHref={href} />
        </>
      ) : null}
      {b.index === 3 && o.deal.docsPack ? (
        <p className="fb-note">
          {o.deal.docsPack.present.length ? `In hand: ${o.deal.docsPack.present.join(", ")}. ` : ""}
          {o.deal.docsPack.missing.length ? <span className="fb-red">Missing: {o.deal.docsPack.missing.join(", ")}.</span> : null}
        </p>
      ) : null}
    </div>
  );
}

/* ---------- Items ---------- */

function Items({ o }: { o: OrderFish }) {
  const lines = (o.deal.po?.lines?.length ? o.deal.po.lines : o.deal.pi?.lines) || [];
  const qty = lines.reduce((t, l) => t + (l.qty || 0), 0);
  const cbm = lines.reduce((t, l) => t + (l.cbm || 0), 0);
  const cur = (o.deal.po?.lines?.length ? o.deal.po?.currency : o.deal.pi?.currency) || "USD";
  if (!lines.length) return <p className="fb-note">No item lines were read from the PO or PI yet.</p>;
  return (
    <div className="fb-table-wrap">
      <table className="fb-table">
        <thead>
          <tr>
            <th>Item</th>
            <th>Description</th>
            <th className="n">Quantity</th>
            <th className="n">Unit price</th>
            <th className="n">Amount ({cur})</th>
            {cbm ? <th className="n">CBM</th> : null}
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td>
                <b>{l.itemCode || `Line ${i + 1}`}</b>
                {l.packing ? <span className="fb-sub">{l.packing}</span> : null}
              </td>
              <td>{l.description || "—"}</td>
              <td className="n">{l.qty ? l.qty.toLocaleString("en-US") : "—"}</td>
              <td className="n">{l.unitPrice ? l.unitPrice.toFixed(2) : "—"}</td>
              <td className="n">{l.amount ? Math.round(l.amount).toLocaleString("en-US") : "—"}</td>
              {cbm ? <td className="n">{l.cbm ? l.cbm.toFixed(2) : "—"}</td> : null}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>Total</td>
            <td>{o.supplier ? `Factory: ${o.supplier}` : ""}</td>
            <td className="n">{qty ? qty.toLocaleString("en-US") : ""}</td>
            <td />
            <td className="n">{lines.some((l) => l.amount) ? Math.round(lines.reduce((t, l) => t + (l.amount || 0), 0)).toLocaleString("en-US") : ""}</td>
            {cbm ? <td className="n">{cbm.toFixed(2)}</td> : null}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/* ---------- Value ---------- */

function Fact({ k, v }: { k: string; v: ReactNode }) {
  if (v === null || v === undefined || v === "") return null;
  return (
    <div className="fb-fact">
      <dt>{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}

const STATUS_LABEL: Record<string, string> = { upcoming: "Upcoming", due: "Due", received: "Received", overdue: "Overdue", waived: "Waived" };

function Value({ o }: { o: OrderFish }) {
  const d = o.deal;
  const lines = d.po?.lines || [];
  const poTotal = d.po?.totalAmount || 0;
  const top = [...lines].filter((l) => l.amount).sort((a, b) => (b.amount || 0) - (a.amount || 0)).slice(0, 5);
  const checkpoints = d.paymentSchedule?.checkpoints || [];
  const docs = d.commercialDocs || [];
  const cbm = d.po?.totalCbm || d.pi?.totalCbm;
  return (
    <div className="fb-value">
      {o.valueNote ? <p className="fb-note fb-note-top">{o.valueNote}.</p> : null}
      <dl className="fb-facts">
        <Fact k="Order value" v={!d.po?.totalAmount && o.value ? money(o.value, o.currency) : null} />
        <Fact k="Buyer PO value" v={d.po?.totalAmount ? money(d.po.totalAmount, d.po.currency || "USD") : null} />
        <Fact k="Factory PI value" v={d.pi?.totalAmount ? money(d.pi.totalAmount, d.pi.currency || "USD") : null} />
        <Fact k="Incoterm" v={o.incoterm} />
        <Fact k="Buyer payment terms" v={d.paymentSchedule?.buyerTerms || d.po?.paymentTerms} />
        <Fact k="Factory payment terms" v={d.paymentSchedule?.factoryTerms || d.pi?.paymentTerms} />
        <Fact k="Route" v={[d.po?.pol || d.booking?.pol, d.po?.pod || d.booking?.pod].filter(Boolean).join(" to ")} />
        <Fact k="Volume" v={cbm ? `${cbm.toFixed(1)} CBM` : null} />
        <Fact k="Freight and handling" v={d.freightDoc?.totalAmount ? money(d.freightDoc.totalAmount, d.freightDoc.currency || "USD") : null} />
      </dl>

      {top.length && poTotal ? (
        <>
          <h4 className="fb-h4">Where the value is</h4>
          <ul className="fb-bars">
            {top.map((l, i) => (
              <li key={i}>
                <span className="fb-bar-k" title={l.description}>{l.itemCode || l.description || `Line ${i + 1}`}</span>
                <span className="fb-bar">
                  <i style={{ width: `${Math.min(100, ((l.amount || 0) / poTotal) * 100)}%` }} />
                </span>
                <span className="fb-bar-v">{(((l.amount || 0) / poTotal) * 100).toFixed(0)}%</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {checkpoints.length ? (
        <>
          <h4 className="fb-h4">Payments</h4>
          <div className="fb-table-wrap">
            <table className="fb-table">
              <thead>
                <tr>
                  <th>Who pays</th>
                  <th>Instalment</th>
                  <th>Due</th>
                  <th>Status</th>
                  <th className="n">Amount</th>
                </tr>
              </thead>
              <tbody>
                {checkpoints.map((c) => (
                  <tr key={c.id}>
                    <td>{c.side === "buyer" ? "Buyer to us" : "Us to factory"}</td>
                    <td>{c.label}</td>
                    <td>{fd(c.dueDate, true)}</td>
                    <td className={c.status === "overdue" ? "fb-red" : ""}>
                      <b>{STATUS_LABEL[c.status] || c.status}</b>
                      {c.receivedAt ? <span className="fb-sub">on {fd(c.receivedAt, true)}</span> : null}
                    </td>
                    <td className="n">{money(c.amountUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      {docs.length ? (
        <>
          <h4 className="fb-h4">Commercial documents read</h4>
          <ul className="fb-src">
            {docs.map((doc, i) => (
              <li key={i}>
                <span className="fb-doc">
                  <b>{doc.docType.toUpperCase()}</b> {doc.docNumber || doc.fileName || ""}
                </span>
                <span>
                  {[doc.totalAmount ? money(doc.totalAmount, doc.currency || "USD") : null, doc.sentAt ? fd(doc.sentAt, true) : null].filter(Boolean).join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

/* ---------- Margin ---------- */

const COMMISSION_STATUS: Record<string, string> = {
  awaiting_fx: "Waiting for the FX rate",
  invoiced: "Invoiced",
  chasing: "Chasing",
  received: "Received",
};

const SOURCE_LABEL: Record<NonNullable<OrderMargin["source"]>, string> = {
  real: "from the commission sheet",
  buyer: "buyer's rate on other POs",
  read: "from the commission checklist",
  saved: "saved buyer rate",
  default: "assumed 5%",
};

/** 3.25 → "3.25%", 5 → "5.0%". */
function pctText(p: number) {
  const r = Math.round(p * 100) / 100;
  return `${Number.isInteger(r * 10) ? r.toFixed(1) : r.toFixed(2)}%`;
}

const assumed = (m: OrderMargin | null) => Boolean(m && m.kind === "agency" && (m.source === "default" || m.source === "saved"));

function CommissionRows({ rows }: { rows: CommissionEntry[] }) {
  return (
    <table className="fb-table fb-comm-rows">
      <thead>
        <tr>
          <th>PO</th>
          <th>File</th>
          <th className="n">Value</th>
          <th className="n">Commission</th>
          <th className="n">Rate</th>
          <th>Note</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={`${r.poKey}|${r.file}|${r.kind}`}>
            <td>{r.po}</td>
            <td title={r.docRef || undefined}>{r.file}</td>
            <td className="n">{r.valueUsd ? money(r.valueUsd) : "—"}</td>
            <td className="n">
              {money(r.realCommissionUsd ?? r.commissionUsd)}
              {r.commissionInr ? <small> ₹{Math.round(r.commissionInr).toLocaleString("en-IN")}</small> : null}
            </td>
            <td className="n">{pctText(r.ratePct)}</td>
            <td>{r.status || (r.payer ? `Billed to ${r.payer}` : "")}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Margin({ o }: { o: OrderFish }) {
  const m = o.margin;
  const low = lowMargin(o);
  if (!m)
    return (
      <p className="fb-note">
        No PO or PI amounts were read for this order.{" "}
        <AskCopilot o={o} text={`On ${o.label}, the buyer PO amount is USD  and the factory PI amount is USD `}>Add them with Copilot</AskCopilot>
      </p>
    );

  if (m.kind === "agency") {
    const ce = o.deal.cashExposure;
    return (
      <div className="fb-value">
        <div className="fb-equation" aria-label="Commission calculation">
          <span>
            <small>Order value</small>
            <b>{money(m.sell)}</b>
          </span>
          <i>×</i>
          <span>
            <small>Commission rate · {SOURCE_LABEL[m.source || "default"]}</small>
            <b>{pctText(m.pct)}</b>
          </span>
          <i>=</i>
          <span className="is-result">
            <small>Commission</small>
            <b>{money(m.amount)}</b>
          </span>
        </div>
        {m.notes?.length ? (
          <p className="fb-note">
            {m.notes.join(". ")}.{" "}
            {m.source === "real" ? null : <Link href="/partners/commissions">Set buyer rates</Link>}
          </p>
        ) : null}
        {m.commissionRows?.length ? <CommissionRows rows={m.commissionRows} /> : null}
        <dl className="fb-facts">
          <Fact k="Status" v={ce?.commissionStatus ? COMMISSION_STATUS[ce.commissionStatus] : o.deal.commission?.complete ? "Settled" : null} />
          <Fact k="FX rate" v={ce?.commissionFxRate || o.deal.commission?.fxRate} />
        </dl>
        {o.deal.commission?.items?.length ? (
          <ul className="fb-check-list">
            {o.deal.commission.items.map((it) => (
              <li key={it.item} className={it.done ? "is-done" : ""}>
                {it.done ? "✓" : "○"} {it.item}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    );
  }

  return (
    <div className="fb-value">
      <div className="fb-equation" aria-label="Margin calculation">
        <span>
          <small>Buyer PO</small>
          <b>{m.sell ? money(m.sell) : <span className="fb-red">Missing</span>}</b>
        </span>
        <i>−</i>
        <span>
          <small>Factory PI</small>
          <b>{m.buy ? money(m.buy) : <span className="fb-red">Missing</span>}</b>
        </span>
        {m.freight ? (
          <>
            <i>−</i>
            <span>
              <small>Freight ({o.incoterm})</small>
              <b>{money(m.freight)}</b>
            </span>
          </>
        ) : null}
        <i>=</i>
        <span className={`is-result${low || m.missing ? " is-bad" : ""}`}>
          <small>Margin</small>
          <b>{m.missing ? "—" : `${money(m.amount)} · ${pctText(m.pct)}`}</b>
        </span>
      </div>
      {m.notes?.length ? <p className="fb-note">{m.notes.join(". ")}.</p> : null}
      {m.missing ? (
        <p className="fb-note fb-red">
          {m.missing} not read from the mail.{" "}
          <AskCopilot o={o} text={`On ${o.label}, the ${m.missing === "Buyer PO amount" ? "buyer PO" : "factory PI"} amount is USD `}>Add it with Copilot</AskCopilot>
        </p>
      ) : low ? (
        <p className="fb-note fb-red">Below the {MARGIN_FLOOR_PCT}% margin floor (POL-FIN-001).</p>
      ) : null}
      {m.lines?.length ? (
        <>
          <h4 className="fb-h4">Margin by item</h4>
          <div className="fb-table-wrap">
            <table className="fb-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="n">Qty</th>
                  <th className="n">Sell</th>
                  <th className="n">Buy</th>
                  <th className="n">Margin</th>
                </tr>
              </thead>
              <tbody>
                {m.lines.map((l) => {
                  const pct = l.sell ? ((l.sell - l.buy) / l.sell) * 100 : 0;
                  return (
                    <tr key={l.code}>
                      <td>
                        <b>{l.code}</b>
                        {l.desc ? <span className="fb-sub">{l.desc}</span> : null}
                      </td>
                      <td className="n">{l.qty.toLocaleString("en-US")}</td>
                      <td className="n">{money(l.sell)}</td>
                      <td className="n">{money(l.buy)}</td>
                      <td className={`n${pct < MARGIN_FLOOR_PCT ? " fb-red" : ""}`}>{pct.toFixed(1)}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
}
