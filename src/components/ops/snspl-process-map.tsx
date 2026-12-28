"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { Badge, Card, CardHeader } from "@/components/ui/primitives";
import {
  APP_STATE_LABEL,
  BUYER_LENSES,
  KIND_LABEL,
  PRIORITY_LABEL,
  SNSPL_OPEN_QUESTIONS,
  SNSPL_PRINCIPLES,
  SNSPL_STAGES,
  allProcessSteps,
  stepAppliesTo,
  type BuyerLensId,
  type FlatStep,
  type ProcessStepDef,
  type StepAppState,
  type StepPriority,
} from "@/lib/trade/snsplProcess";

const APP_TONE: Record<StepAppState, "success" | "warning" | "neutral"> = { built: "success", partly: "warning", none: "neutral" };
const PRI_TONE: Record<StepPriority, "danger" | "warning" | "neutral"> = { M: "danger", S: "warning", L: "neutral" };

/**
 * SNSPL order lifecycle: the 8 stages from offer to cash. Pick a buyer to see only the
 * steps that apply to it; open a stage for its steps, who does them, what goes in and
 * out, the rules, and what is still open.
 */
export function SnsplLifecycle() {
  const [lens, setLens] = useState<BuyerLensId>("all");
  const [stageId, setStageId] = useState(3);
  const stage = SNSPL_STAGES.find((s) => s.id === stageId) || SNSPL_STAGES[0]!;
  const lensNote = BUYER_LENSES.find((l) => l.id === lens)?.note;

  return (
    <div className="pm">
      <div className="pm-lens" role="group" aria-label="Show the steps for one buyer">
        {BUYER_LENSES.map((l) => (
          <button key={l.id} type="button" className="pm-chip" aria-pressed={lens === l.id} onClick={() => setLens(l.id)}>
            {l.label}
          </button>
        ))}
      </div>
      {lensNote ? <p className="pm-note">{lensNote}</p> : null}

      <ol className="pm-stages" aria-label="Stages">
        {SNSPL_STAGES.map((s) => {
          const live = s.steps.filter((x) => x.kind !== "gate");
          const hit = live.filter((x) => stepAppliesTo(x, lens) === "y").length;
          const open = s.steps.filter((x) => x.q).length;
          return (
            <li key={s.id}>
              <button type="button" className="pm-stage" aria-pressed={s.id === stageId} onClick={() => setStageId(s.id)}>
                <span className="pm-stage-no">{s.id}</span>
                <span className="pm-stage-name">{s.name}</span>
                <span className="pm-stage-meta">
                  {lens === "all" ? `${live.length} steps` : `${hit} of ${live.length} steps`}
                  {open ? ` · ${open} open` : ""}
                </span>
                <span className="pm-stage-dept">{s.dept}</span>
              </button>
            </li>
          );
        })}
      </ol>

      <Card className="mt-4 overflow-hidden">
        <CardHeader title={`${stage.id}. ${stage.name}`} description={`${stage.one} · ${stage.dept}`} />
        <ul className="pm-steps">
          {stage.steps.map((x) => (
            <StepRow key={x.id} x={x} lens={lens} />
          ))}
        </ul>
        <p className="pm-app">In the app today: {stage.appBone}</p>
      </Card>
    </div>
  );
}

function StepRow({ x, lens }: { x: ProcessStepDef; lens: BuyerLensId }) {
  const applies = stepAppliesTo(x, lens);
  const kind = x.kind === "gate" ? "gate" : x.kind === "confirm" || x.tbc ? "confirm" : x.kind;
  return (
    <li className={`pm-step k-${kind}${applies === "n" ? " is-off" : ""}`}>
      <details>
        <summary>
          <ChevronRight className="pm-caret" aria-hidden />
          <span className="pm-step-id">{x.id}</span>
          <span className="pm-step-t">
            {x.t}
            {x.s ? <small>{x.s}</small> : null}
          </span>
          <span className="pm-step-tags">
            {applies === "n" ? <Badge>Not for this buyer</Badge> : applies === "tbc" ? <Badge tone="warning">Not known for this buyer</Badge> : null}
            {x.kind !== "all" ? <Badge tone={x.kind === "gate" ? "info" : x.kind === "if" ? "warning" : "neutral"}>{KIND_LABEL[x.kind]}</Badge> : null}
            {x.q ? <Badge tone="danger">Open question</Badge> : null}
          </span>
        </summary>
        <div className="pm-step-body">
          <dl>
            {x.who ? <Fact k="Who" v={x.who} /> : null}
            {x.in ? <Fact k="Needs" v={x.in} /> : null}
            {x.out ? <Fact k="Produces" v={x.out} /> : null}
            {x.docs?.length ? <Fact k="Papers" v={x.docs.join(", ")} /> : null}
            {x.fields?.length ? <Fact k="Fields kept" v={x.fields.join(", ")} /> : null}
            {x.rules?.length ? <Fact k="Rules" v={x.rules.join(" · ")} /> : null}
            {x.only?.length ? <Fact k="Applies to" v={x.only.map((o) => BUYER_LENSES.find((l) => l.id === o)?.label || o).join(", ")} /> : null}
            {x.ex?.length ? <Fact k="Seen in the mail" v={x.ex.map(([a, b]) => `${a} (${b})`).join("; ")} /> : null}
            {x.req ? <Fact k={`REQ-${x.id}`} v={x.req} /> : null}
            <Fact
              k="In the app"
              v={
                <>
                  <Badge tone={APP_TONE[x.app]}>{APP_STATE_LABEL[x.app]}</Badge>
                  {x.appnote ? <span className="pm-appnote">{x.appnote}</span> : null}
                </>
              }
            />
            {x.q ? <Fact k="Still open" v={<span className="pm-red">{x.q}</span>} /> : null}
          </dl>
        </div>
      </details>
    </li>
  );
}

function Fact({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div>
      <dt>{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}

type ReqFilter = "all" | StepPriority | "none" | "partly";
const REQ_FILTERS: [ReqFilter, string][] = [
  ["all", "All"],
  ["M", "Must"],
  ["S", "Should"],
  ["L", "Later"],
  ["none", "Not built"],
  ["partly", "Partly built"],
];

const appliesText = (x: FlatStep) =>
  x.only ? x.only.map((o) => BUYER_LENSES.find((l) => l.id === o)?.label || o).join(", ") : "Every buyer";

/** Every step as a requirement, to copy into a ticket or download. */
export function SnsplRequirements() {
  const all = useMemo(() => allProcessSteps(), []);
  const [filter, setFilter] = useState<ReqFilter>("all");
  const rows = all.filter((x) => filter === "all" || x.p === filter || x.app === filter);
  const count = (p: StepPriority) => all.filter((x) => x.p === p).length;
  const built = (a: StepAppState) => all.filter((x) => x.app === a).length;

  const markdown = () =>
    "| ID | Stage | Requirement | Applies to | Priority | In app today |\n|---|---|---|---|---|---|\n" +
    all
      .map((x) => `| REQ-${x.id} | ${x.stage}. ${x.stageName} | ${(x.req || x.t).replace(/\|/g, "/")} | ${appliesText(x)} | ${PRIORITY_LABEL[x.p]} | ${APP_STATE_LABEL[x.app]} |`)
      .join("\n");
  const copy = () =>
    navigator.clipboard
      .writeText(markdown())
      .then(() => toast.success("Requirements copied as Markdown"))
      .catch(() => toast.error("Could not copy. Try Download CSV."));
  const download = () => {
    const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const csv = ["ID,Stage,Step,Requirement,Applies to,Priority,In app today,App note,Open question"]
      .concat(
        all.map((x) =>
          [`REQ-${x.id}`, `${x.stage}. ${x.stageName}`, x.t, x.req || "", appliesText(x), PRIORITY_LABEL[x.p], APP_STATE_LABEL[x.app], x.appnote || "", x.q || ""]
            .map(q)
            .join(","),
        ),
      )
      .join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "snspl-requirements.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="pm">
      <p className="pm-lead">
        {all.length} steps, each with a requirement. {count("M")} must, {count("S")} should, {count("L")} later. In the app
        today: {built("built")} built, {built("partly")} partly built, {built("none")} not built yet.
      </p>
      <Card className="mb-4 overflow-hidden">
        <CardHeader title="UI principles" description="From the client feedback and the whiteboards" />
        <ul className="pm-principles">
          {SNSPL_PRINCIPLES.map(([t, d]) => (
            <li key={t}>
              <b>{t}</b>
              <span>{d}</span>
            </li>
          ))}
        </ul>
      </Card>
      <div className="pm-toolbar">
        <div className="pm-lens" role="group" aria-label="Filter requirements">
          {REQ_FILTERS.map(([id, label]) => (
            <button key={id} type="button" className="pm-chip" aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {label}
            </button>
          ))}
        </div>
        <span className="pm-actions">
          <button type="button" className="fb-step-btn" onClick={copy}>
            Copy as Markdown
          </button>
          <button type="button" className="fb-ask-link" onClick={download}>
            Download CSV
          </button>
        </span>
      </div>
      <div className="e3-table-wrap oj-scroll">
        <table className="e3-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Stage</th>
              <th>Requirement</th>
              <th>Applies to</th>
              <th>Priority</th>
              <th>In app today</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.id}>
                <td className="whitespace-nowrap font-semibold">REQ-{x.id}</td>
                <td className="whitespace-nowrap">
                  {x.stage}. {x.stageName}
                </td>
                <td className="pm-req">{x.req || x.t}</td>
                <td>{appliesText(x)}</td>
                <td>
                  <Badge tone={PRI_TONE[x.p]}>{PRIORITY_LABEL[x.p]}</Badge>
                </td>
                <td>
                  <Badge tone={APP_TONE[x.app]}>{APP_STATE_LABEL[x.app]}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** What the walkthrough, the whiteboards and the mail could not settle. */
export function SnsplOpenQuestions() {
  return (
    <div className="pm">
      <p className="pm-lead">
        {SNSPL_OPEN_QUESTIONS.length} things still to confirm with SNSPL. Each one is also shown on its step in the order
        lifecycle; answers change the steps shown inside each order.
      </p>
      <div className="e3-table-wrap">
        <table className="e3-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Question</th>
              <th>Stage</th>
              <th>Raised by</th>
            </tr>
          </thead>
          <tbody>
            {SNSPL_OPEN_QUESTIONS.map((x, i) => (
              <tr key={x.q}>
                <td>{i + 1}</td>
                <td className="pm-req">{x.q}</td>
                <td className="whitespace-nowrap">
                  {x.stage}. {SNSPL_STAGES[x.stage - 1]?.name}
                </td>
                <td className="whitespace-nowrap">{x.who}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
