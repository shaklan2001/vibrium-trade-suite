"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Check, ChevronDown, CircleAlert, Minus } from "lucide-react";
import {
  MILESTONES,
  expectedBasis,
  journeyDay,
  type Journey,
  type JourneyStep,
} from "@/lib/trade/orderJourney";

/**
 * The one card that says what to do next on an order: the step, who does it, by when,
 * and the short list to get it done. The only highlighted block on an order.
 */
export function NextStepCard({
  journey,
  person,
  issues,
  actions,
}: {
  journey: Journey;
  /** The named person on the team, when the mail tells us. */
  person?: string | null;
  /** Red flags to clear first. */
  issues?: string[];
  actions?: ReactNode;
}) {
  const cur = journey.current;
  const step = Math.min(journey.done + 1, journey.total);
  const pct = journey.total ? Math.round((journey.done / journey.total) * 100) : 0;

  if (journey.closed || !cur) {
    return (
      <section className="oj-next is-closed" aria-label="Next step">
        <div className="oj-next-top">
          <span className="oj-tag">Closed</span>
          <span className="oj-prog">
            All {journey.total} steps done
            <i>
              <u style={{ width: "100%" }} />
            </i>
          </span>
        </div>
        <h3>Nothing left to do on this order</h3>
        <p className="oj-now">Money is in and SNSPL&apos;s commission is settled.</p>
        {actions ? <div className="oj-actions">{actions}</div> : null}
      </section>
    );
  }

  const d = cur.def;
  return (
    <section className={`oj-next${cur.lateDays ? " is-late" : ""}`} aria-label="Next step">
      <div className="oj-next-top">
        <span className="oj-tag">Next step</span>
        <span className="oj-prog">
          Step {step} of {journey.total}
          <i>
            <u style={{ width: `${pct}%` }} />
          </i>
        </span>
      </div>
      <h3>{d.now}</h3>
      <dl className="oj-facts">
        <div>
          <dt>Step</dt>
          <dd>{d.label}</dd>
        </div>
        <div>
          <dt>Who does it</dt>
          <dd>{person ? `${person} · ${d.owner}` : d.owner}</dd>
        </div>
        <div>
          <dt>{cur.lateDays ? "Was due" : "Expected"}</dt>
          <dd className={cur.lateDays ? "oj-red" : undefined}>
            {cur.expected ? (
              <>
                {journeyDay(cur.expected)}
                {cur.lateDays ? ` · late by ${cur.lateDays} ${cur.lateDays === 1 ? "day" : "days"}` : ""}
              </>
            ) : (
              <span className="oj-muted">No PO date, so no date yet</span>
            )}
          </dd>
        </div>
      </dl>
      {issues && issues.length ? (
        <p className="oj-issues">
          <CircleAlert aria-hidden />
          <span>
            <b>Fix first:</b> {issues.join(" · ")}
          </span>
        </p>
      ) : null}
      <ol className="oj-todo">
        {d.todo.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ol>
      {actions ? <div className="oj-actions">{actions}</div> : null}
    </section>
  );
}

const STATE_TEXT: Record<JourneyStep["state"], string> = {
  done: "Done",
  now: "Now",
  later: "Not yet",
  skip: "Food and treats only",
  missing: "Passed, no paper for it",
};

/** Every step of the order, with its expected date. */
export function JourneyList({ journey, onPick }: { journey: Journey; onPick?: (s: JourneyStep) => void }) {
  return (
    <div className="oj-list">
      <div className="oj-list-head">
        <b>Journey and expected dates</b>
        <ExpectedHelp />
      </div>
      {journey.undated ? (
        <p className="oj-note">This order has no PO date in the records, so expected dates can&apos;t be worked out yet.</p>
      ) : null}
      <ol>
        {journey.steps.map((s) => {
          const Row = onPick ? "button" : "div";
          return (
            <li key={s.def.key}>
              <Row
                {...(onPick ? { type: "button" as const, onClick: () => onPick(s) } : {})}
                className={`oj-row k-${s.state}`}
              >
                <span className="oj-dot" aria-hidden>
                  {s.state === "done" ? <Check /> : s.state === "missing" ? "!" : s.state === "skip" ? <Minus /> : null}
                </span>
                <span className="oj-name">
                  {s.def.label}
                  {s.def.optional ? <small> · optional</small> : null}
                </span>
                <span className="oj-state">{STATE_TEXT[s.state]}</span>
                <span className={`oj-date${s.lateDays ? " oj-red" : ""}`}>
                  {s.expected ? (
                    <>
                      {s.lateDays ? "was due " : "expected "}
                      {journeyDay(s.expected)}
                      {s.lateDays ? ` · late ${s.lateDays} d` : ""}
                    </>
                  ) : null}
                </span>
              </Row>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** How the expected dates are worked out, opened in place. */
export function ExpectedHelp() {
  const [open, setOpen] = useState(false);
  return (
    <div className="oj-help">
      <button type="button" className="oj-link" aria-expanded={open} onClick={() => setOpen((x) => !x)}>
        How dates are worked out
        <ChevronDown aria-hidden />
      </button>
      {open ? (
        <div className="oj-help-body">
          <p>
            When a PO comes in, each step gets a date: the PO date plus the usual number of days. Once the ship sails,
            later steps count from the sailing date. If the current step is late, every later step moves by the same
            delay.
          </p>
          <table>
            <tbody>
              {MILESTONES.map((m) => (
                <tr key={m.key}>
                  <th scope="row">{m.label}</th>
                  <td>+{m.days} days</td>
                  <td className={m.basis === "history" ? "oj-ok" : "oj-muted"}>{expectedBasis(m)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="oj-muted">
            Only 198 of 889 POs in the PO master carry a PO date, so most steps still use estimates. See the{" "}
            <Link href="/docs" className="oj-link">
              process map
            </Link>{" "}
            for what each step involves.
          </p>
        </div>
      ) : null}
    </div>
  );
}
