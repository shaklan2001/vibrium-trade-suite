/**
 * Container & CBM checker: catches container planning mistakes in mails and documents early,
 * before a booking or a shipment goes wrong.
 *
 * Reads what people wrote ("1 x 40'HC", "2x40hc and 1x20", "40ft Container: 67.99 CBM",
 * "Total 129.67 CBM", "2.5 containers") and the CBM on the deal's PO / PI, and flags:
 *   over_capacity   a container is given more CBM than it can physically hold
 *   tight           more than is usually loadable (pallets, gaps): check it really fits
 *   gp_or_hc        fits a 40' high cube but not a 40' standard: say which one is booked
 *   plan_too_small  the total CBM does not fit the containers planned
 *   underused       the planned containers are mostly empty: a smaller one, or LCL, may do
 *   fractional      "2.5 containers": containers come whole
 *   doc_mismatch    PO and PI (or a document's lines and its total) disagree on CBM
 *   plan_conflict   the booking says one container plan and the latest mail another
 * Client-safe and pure.
 */

export type ContainerType = "20GP" | "40GP" | "40HC" | "45HC";

/** Inside volume (what physically fits) and what is usually loaded in practice, in CBM. */
export const CONTAINER_CBM: Record<ContainerType, { inside: number; loadable: number; label: string }> = {
  "20GP": { inside: 33.2, loadable: 28, label: "20'" },
  "40GP": { inside: 67.7, loadable: 58, label: "40' standard" },
  "40HC": { inside: 76.4, loadable: 68, label: "40' HC" },
  "45HC": { inside: 86, loadable: 76, label: "45' HC" },
};

/** One container line of a plan. `type` is null for "40ft" without GP / HC (could be either). */
export type PlannedContainer = { count: number; size: "20" | "40" | "45"; type: ContainerType | null; cbm: number | null };

export type ContainerRule =
  | "over_capacity"
  | "tight"
  | "gp_or_hc"
  | "plan_too_small"
  | "underused"
  | "fractional"
  | "doc_mismatch"
  | "plan_conflict";

export const RULE_LABELS: Record<ContainerRule, string> = {
  over_capacity: "More CBM than the container holds",
  tight: "Above what is usually loadable",
  gp_or_hc: "Fits only a 40' high cube",
  plan_too_small: "Containers planned are too few",
  underused: "Containers mostly empty",
  fractional: "Part of a container",
  doc_mismatch: "Documents disagree on CBM",
  plan_conflict: "Container plan changed",
};

export type CheckSource = {
  /** Stable key: message id, or "doc:<file>" for a document. */
  key: string;
  label: string;
  date: string | null;
  href?: string | null;
  text: string;
};

export type ContainerFlag = {
  /** Stable across runs for the same finding (rule + source + figures), so a review sticks to it. */
  id: string;
  rule: ContainerRule;
  severity: "error" | "warning";
  message: string;
  /** What a corrected figure would look like, when the checker can say. */
  suggestion: string | null;
  source: { key: string; label: string; date: string | null; href: string | null };
};

const NUM = String.raw`(\d{1,4}(?:[.,]\d{1,3})?)`;
const toNum = (s: string) => Number(s.replace(",", "."));
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

function typeOf(size: string, kind: string | undefined): { size: PlannedContainer["size"]; type: ContainerType | null } {
  const k = (kind || "").toLowerCase().replace(/\s+/g, "");
  const hc = /^(hc|hq|highcube|hcube)$/.test(k);
  const gp = /^(gp|dc|std|standard|dv|sd)$/.test(k);
  if (size === "20") return { size: "20", type: "20GP" };
  if (size === "45") return { size: "45", type: "45HC" };
  return { size: "40", type: hc ? "40HC" : gp ? "40GP" : null };
}

// "1 x 40'HC", "2x40hc", "1X40'HQ", "2 nos 40 ft", "1 * 20'", "3 x 40 ft high cube"
const PLAN_RE = new RegExp(
  String.raw`\b${NUM}\s*(?:x|×|\*|nos?\.?\s*(?:of\s*)?)\s*(20|40|45)\s*(?:'|’|′|"|\s?ft\.?|\s?feet|\s?fcl)?\s*(hc|hq|high\s*cube|gp|dc|std|standard|dv)?\b`,
  "gi",
);
// "40ft Container: 67.99 CBM", "20' container - 27.56 cbm"
const SIZED_CBM_RE = new RegExp(
  String.raw`\b(20|40|45)\s*(?:'|’|′|\s?ft\.?|\s?feet)\s*(hc|hq|high\s*cube|gp|dc|std)?\s*(?:container|cntr|ctnr)?\s*[:=\-–]?\s*(?:approx\.?\s*)?${NUM}\s*cbms?\b`,
  "gi",
);
// "Total CBM: 129.67", "total volume 129.67 cbm", "129.67 CBM in total"
const TOTAL_RE = new RegExp(
  String.raw`\btotal[ \t]*(?:cbm|volume|vol\.?)[ \t]*(?:is|of|:|=|-)?[ \t]*${NUM}|\btotal[ \t]*(?:is|of|:|=|-)?[ \t]*${NUM}[ \t]*cbms?\b|\b${NUM}[ \t]*cbms?[ \t]*(?:in[ \t]+)?total\b`,
  "gi",
);
const FRACTION_RE = new RegExp(String.raw`(?<![\d.])(\d\.\d{1,2}|\d[ \t]*½|\d[ \t]+and[ \t]+a[ \t]+half)[ \t]*(?:x[ \t]*(?:20|40|45)\S*[ \t]*)?(?:containers?|cntrs?|fcls?)\b`, "gi");

/** Container lines a text states ("2x40hc and 1x20" → two lines). */
export function containerPlan(text: string): PlannedContainer[] {
  const out: PlannedContainer[] = [];
  for (const m of text.matchAll(PLAN_RE)) {
    const count = toNum(m[1]!);
    if (!(count > 0 && count <= 50)) continue;
    // "40 x 20" read from carton sizes ("60 x 40 x 45 cm") is not a plan.
    const after = text.slice(m.index! + m[0].length, m.index! + m[0].length + 6);
    if (/^\s*(x|×|\*|cm|mm)/i.test(after)) continue;
    const before = text.slice(Math.max(0, m.index! - 4), m.index!);
    if (/(x|×|\*)\s*$/i.test(before)) continue;
    const t = typeOf(m[2]!, m[3]);
    out.push({ count, ...t, cbm: null });
  }
  // The same line said twice (subject + body, a recap) is one line of the plan.
  const seen = new Set<string>();
  return out.filter((p) => {
    const k = `${p.count}|${p.size}|${p.type}`;
    return !seen.has(k) && seen.add(k);
  });
}

/** "40ft Container: 67.99 CBM" pairs. */
export function sizedCbm(text: string): { size: PlannedContainer["size"]; type: ContainerType | null; cbm: number }[] {
  const out: { size: PlannedContainer["size"]; type: ContainerType | null; cbm: number }[] = [];
  for (const m of text.matchAll(SIZED_CBM_RE)) {
    const cbm = toNum(m[3]!);
    if (!(cbm > 0 && cbm < 200)) continue;
    out.push({ ...typeOf(m[1]!, m[2]), cbm });
  }
  return out;
}

/** The total CBM a text states, if any (the largest "total" figure). */
export function statedTotalCbm(text: string): number | null {
  const vals: number[] = [];
  for (const m of text.matchAll(TOTAL_RE)) {
    const raw = m[1] || m[2] || m[3];
    if (!raw) continue;
    const n = toNum(raw);
    if (n > 0 && n < 2000) vals.push(n);
  }
  return vals.length ? Math.max(...vals) : null;
}

function planText(plan: PlannedContainer[]) {
  return plan.map((p) => `${p.count} x ${p.type ? CONTAINER_CBM[p.type].label : `${p.size}'`}`).join(" + ");
}

/** Capacity of a plan; a 40' of unknown type counts as a high cube (the generous reading). */
function capacity(plan: PlannedContainer[], key: "inside" | "loadable") {
  return plan.reduce((n, p) => n + p.count * CONTAINER_CBM[p.type ?? (p.size === "40" ? "40HC" : p.size === "20" ? "20GP" : "45HC")][key], 0);
}

/** The smallest whole-container plan for a CBM (40' HCs, then a 20' for a small rest). */
export function suggestPlan(cbm: number): string {
  if (cbm <= 15) return "LCL (part load), or 1 x 20'";
  if (cbm <= CONTAINER_CBM["20GP"].loadable) return "1 x 20'";
  const hc = CONTAINER_CBM["40HC"].loadable;
  let n = Math.floor(cbm / hc);
  const rest = cbm - n * hc;
  if (rest <= 0.5) return `${n} x 40' HC`;
  if (rest <= CONTAINER_CBM["20GP"].loadable) return n ? `${n} x 40' HC + 1 x 20'` : "1 x 20'";
  n += 1;
  return `${n} x 40' HC`;
}

function hash(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function flag(
  rule: ContainerRule,
  severity: ContainerFlag["severity"],
  src: CheckSource,
  figures: string,
  message: string,
  suggestion: string | null = null,
): ContainerFlag {
  return {
    // Rule + figures: the same finding repeated in several mails is one finding.
    id: `${rule}-${hash(figures)}`,
    rule,
    severity,
    message,
    suggestion,
    source: { key: src.key, label: src.label, date: src.date, href: src.href ?? null },
  };
}

/** Everything one mail or document gets wrong about containers and CBM. */
export function checkSource(src: CheckSource): ContainerFlag[] {
  const text = src.text || "";
  const out: ContainerFlag[] = [];

  for (const s of sizedCbm(text)) {
    const fig = `${s.size}|${s.type}|${s.cbm}`;
    if (s.type) {
      const c = CONTAINER_CBM[s.type];
      if (s.cbm > c.inside) {
        out.push(flag("over_capacity", "error", src, fig, `${s.cbm} CBM is put in one ${c.label} container, which holds at most ${c.inside} CBM.`, `Split it, e.g. ${suggestPlan(s.cbm)}.`));
      } else if (s.cbm > c.loadable) {
        out.push(flag("tight", "warning", src, fig, `${s.cbm} CBM in one ${c.label}: usually about ${c.loadable} CBM can be loaded. Check the stuffing plan fits.`));
      }
    } else if (s.size === "40") {
      const gp = CONTAINER_CBM["40GP"];
      const hc = CONTAINER_CBM["40HC"];
      if (s.cbm > hc.inside) {
        out.push(flag("over_capacity", "error", src, fig, `${s.cbm} CBM is put in one 40' container; even a 40' HC holds at most ${hc.inside} CBM.`, `Split it, e.g. ${suggestPlan(s.cbm)}.`));
      } else if (s.cbm > gp.loadable) {
        out.push(
          flag(
            "gp_or_hc",
            s.cbm > hc.loadable ? "error" : "warning",
            src,
            fig,
            `${s.cbm} CBM in a "40ft" container fits only a 40' high cube (a 40' standard loads about ${gp.loadable} CBM${s.cbm > hc.loadable ? `, and even a HC usually about ${hc.loadable}` : ""}). Confirm a 40' HC is booked.`,
          ),
        );
      }
    }
  }

  const plan = containerPlan(text);
  const total = statedTotalCbm(text);
  if (plan.length && total) {
    const inside = capacity(plan, "inside");
    const loadable = capacity(plan, "loadable");
    const fig = `${planText(plan)}|${total}`;
    if (total > inside) {
      out.push(flag("plan_too_small", "error", src, fig, `Total ${total} CBM does not fit ${planText(plan)} (at most ${round(inside, 1)} CBM).`, `Plan about ${suggestPlan(total)}.`));
    } else if (total > loadable) {
      out.push(flag("plan_too_small", "warning", src, fig, `Total ${total} CBM is more than ${planText(plan)} usually loads (about ${round(loadable, 1)} CBM).`, `Check the stuffing plan, or plan ${suggestPlan(total)}.`));
    } else if (total < loadable * 0.5 && loadable - total > CONTAINER_CBM["40HC"].loadable * 0.8) {
      out.push(flag("underused", "warning", src, fig, `Only ${total} CBM for ${planText(plan)} (about ${round(loadable, 1)} CBM loadable): the containers would be mostly empty.`, `${suggestPlan(total)} may be enough.`));
    }
  }

  for (const m of text.matchAll(FRACTION_RE)) {
    const raw = m[1]!.replace(/\s+and\s+a\s+half/, ".5").replace(/\s*½/, ".5");
    const n = Number(raw);
    if (!Number.isFinite(n) || Number.isInteger(n) || n <= 1 || n >= 10) continue;
    out.push(flag("fractional", "warning", src, `${n}`, `"${m[0].trim()}": containers are booked whole.`, `Book ${Math.ceil(n)} containers, or a mix such as ${Math.floor(n)} x 40' HC + 1 x 20' for the rest.`));
  }

  const seen = new Set<string>();
  return out.filter((f) => !seen.has(f.id) && seen.add(f.id));
}

export type DocCbm = { label: string; key: string; kind: "po" | "pi"; date: string | null; totalCbm: number | null; lineCbm: number[] };

/** PO vs PI CBM, and each document's lines vs its own total. */
export function checkDocuments(docs: DocCbm[]): ContainerFlag[] {
  const out: ContainerFlag[] = [];
  for (const d of docs) {
    const sum = round(d.lineCbm.filter((n) => n > 0).reduce((a, b) => a + b, 0));
    // A ratio above 3 is a misread (weight or carton count read as CBM), not a planning mistake.
    const ratio = d.totalCbm && sum ? Math.max(sum, d.totalCbm) / Math.min(sum, d.totalCbm) : 1;
    // Only when every line has a CBM read: a line without one is a reading gap, not an arithmetic mistake.
    const complete = d.lineCbm.length > 1 && d.lineCbm.every((n) => n > 0);
    if (d.totalCbm && sum > 0 && complete && ratio <= 3 && Math.abs(sum - d.totalCbm) > Math.max(0.5, d.totalCbm * 0.03)) {
      const src: CheckSource = { key: d.key, label: d.label, date: d.date, text: "" };
      // A warning: the lines are as read from the file, and a line the reader missed looks the same.
      out.push(flag("doc_mismatch", "warning", src, `${sum}|${d.totalCbm}`, `${d.label}: the lines read from the file add up to ${sum} CBM but its total says ${d.totalCbm} CBM. Open the file to check.`, "If the file is wrong, ask for a corrected one before the container is planned."));
    }
  }
  // One PO and one PI for the same order: their CBM should agree. With several, they are different orders or containers.
  const pos = docs.filter((d) => d.kind === "po" && d.totalCbm);
  const pis = docs.filter((d) => d.kind === "pi" && d.totalCbm);
  if (pos.length === 1 && pis.length === 1) {
    const a = pos[0]!;
    const b = pis[0]!;
    const ratio = Math.max(a.totalCbm!, b.totalCbm!) / Math.min(a.totalCbm!, b.totalCbm!);
    if (ratio <= 3 && Math.abs(a.totalCbm! - b.totalCbm!) > Math.max(0.5, Math.max(a.totalCbm!, b.totalCbm!) * 0.05)) {
      const src: CheckSource = { key: `${a.key}|${b.key}`, label: `${a.label} vs ${b.label}`, date: b.date, text: "" };
      out.push(flag("doc_mismatch", "warning", src, `${a.totalCbm}|${b.totalCbm}`, `${a.label} says ${a.totalCbm} CBM, ${b.label} says ${b.totalCbm} CBM. Which is correct?`));
    }
  }
  return out;
}

/** The booking's equipment against the newest container plan in the mails. */
export function checkPlanConflict(bookingEquipment: string | null | undefined, latest: CheckSource | null): ContainerFlag[] {
  if (!bookingEquipment || !latest) return [];
  const booked = containerPlan(bookingEquipment);
  const said = containerPlan(latest.text);
  if (!booked.length || !said.length) return [];
  const sig = (p: PlannedContainer[]) =>
    p
      .map((x) => `${x.count}x${x.size}`)
      .sort()
      .join("+");
  if (sig(booked) === sig(said)) return [];
  return [
    flag("plan_conflict", "warning", latest, `${sig(booked)}|${sig(said)}`, `The booking is for ${planText(booked)}, but the latest mail plans ${planText(said)}.`, "Update the booking or confirm which plan is final."),
  ];
}
