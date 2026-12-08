/**
 * Material changes told to Copilot ("change the PO value of PO 9086 to $12,000", "set incoterm to FOB",
 * "move PO 9086 to booking"). Reads the message into field changes; the server resolves the deal and
 * the confirm card saves them as the same hand-set overrides the deal page's Corrections card uses.
 * Client-safe and pure. Deliberately conservative: a miss falls through to a normal Copilot answer,
 * and every hit is shown for confirmation before anything is saved.
 */
import { ALL_STAGES, STAGE_LABELS, type DealStage } from "@/types/trade";
import { amountsIn } from "./dealUpdate";
import { cleanOverrideValue, OVERRIDE_LABELS, type OverrideField } from "./dealOverride";

export type ParsedChange = { field: OverrideField; value: string | number };

export type ParsedDealChange = {
  changes: ParsedChange[];
  stage: DealStage | null;
  /** The message in the person's words, kept as the reason on the record. */
  note: string;
  /** The message with the changed values removed: what is left names the deal. */
  dealText: string;
};

/** Field phrases, longest first so "po value" wins over "value". */
const FIELD_PHRASES: [OverrideField, RegExp][] = [
  ["poNumber", /\bpo\s*(?:number|no\.?|num)\b/i],
  ["piValue", /\b(?:pi|proforma(?:\s+invoice)?)\s*(?:value|amount|total)\b|\bfactory\s+(?:value|amount|total)\b/i],
  ["poValue", /\b(?:po|order|buyer)\s*(?:value|amount|total)\b|\b(?:order|po)\s+price\b|\btotal\s+(?:order\s+)?value\b/i],
  ["paymentTerms", /\bpayment\s+terms?\b/i],
  ["readyDate", /\b(?:cargo\s+|goods\s+|production\s+)?ready\s+(?:date|by|on)\b|\bready\s+date\b/i],
  ["totalCbm", /\b(?:total\s+)?cbm\b|\btotal\s+volume\b/i],
  ["incoterm", /\bincoterms?\b/i],
  ["currency", /\bcurrency\b/i],
  ["buyer", /\bbuyer(?:\s+name)?\b/i],
  ["factory", /\b(?:factory|supplier)(?:\s+name)?\b/i],
];

const VERB = /\b(?:change|changed|set|update|correct|fix|revise|amend|edit|make|move|mark|put|push|shift|replace)\b/i;
const POLITE = /^(?:hey\s+|hi\s+)?(?:copilot[,:]?\s+)?(?:please\s+|pls\s+|kindly\s+)?(?:(?:can|could|would)\s+you\s+(?:please\s+)?)?/i;
const QUESTION_START = /^(?:what|which|how|did|does|do|has|have|is|are|was|were|when|who|why|where|show|list|tell me|give me|find|search|explain|any)\b/i;

// After a field phrase: an optional deal reference ("of PO 9086"), then the connector.
const REF_BETWEEN = String.raw`(?:\s+(?:of|for|on|in)\s+(?:the\s+)?(?:(?:po|order|deal)\s*(?:no\.?|number|#)?\s*)?[A-Za-z0-9][A-Za-z0-9/_-]*)?`;
const CONNECTOR = new RegExp(String.raw`^${REF_BETWEEN}\s*(?:\bto\b|\bas\b|=|:|\bis\b|\bshould be\b|\bwill be\b)\s*`, "i");
// A deal reference left on the end of a value: "… 12,000 for PO 9086".
const TAIL_REF = /\s+(?:for|on|of|in)\s+(?:the\s+)?(?:(?:po|order|deal)\b.*|[A-Z]{0,3}\d{4,}[A-Za-z0-9/_-]*|[^.]{1,60}?\b(?:deal|po|order))\s*$/i;

const INCOTERMS = /\b(EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP)\b/i;

const STAGE_WORDS: [DealStage, RegExp][] = [
  ["docs_payment", /docs?\s*(?:&|and)?\s*payments?|documents?(?:\s+and\s+payments?)?/],
  ["pi_po", /pi\s*[/&-]?\s*po|pi\s+and\s+po|proforma/],
  ["requirement", /requirements?/],
  ["outreach", /(?:factory\s+)?outreach/],
  ["quoting", /quot(?:e|es|ing)/],
  ["selection", /(?:buyer\s+)?selection/],
  ["artwork", /artwork/],
  ["samples", /samples?/],
  ["packaging", /packaging|packing/],
  ["production", /production/],
  ["booking", /booking/],
  ["closed", /closed?|completed?|done/],
];

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/** A date the text names (ISO, 30/12/2026, "30 Dec", "Dec 30 2026"); a missing year means the next such day. */
export function futureDateIn(text: string, now = new Date()): string | null {
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(text);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const ok = (y: number, mo: number, d: number) => mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && !Number.isNaN(Date.parse(`${y}-${pad(mo)}-${pad(d)}`));
  const dmy = /\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d{2}|\d{2})\b/.exec(text);
  if (dmy) {
    const y = dmy[3]!.length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
    if (ok(y, Number(dmy[2]), Number(dmy[1]))) return `${y}-${pad(Number(dmy[2]))}-${pad(Number(dmy[1]))}`;
  }
  const named = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:,?\s+(20\d{2}))?\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d{2}))?\b/i.exec(text);
  if (!named) return null;
  const day = Number(named[1] || named[5]);
  const mon = MONTHS.indexOf((named[2] || named[4])!.toLowerCase().slice(0, 3)) + 1;
  let y = Number(named[3] || named[6]) || now.getFullYear();
  if (!(named[3] || named[6]) && Date.parse(`${y}-${pad(mon)}-${pad(day)}`) < now.getTime() - 30 * 86_400_000) y += 1;
  return ok(y, mon, day) ? `${y}-${pad(mon)}-${pad(day)}` : null;
}

/** One field's typed value → the value to store, or null when it does not read as one. */
function valueFor(field: OverrideField, raw: string, now: Date): { value: string | number; currency?: string } | null {
  const text = raw.replace(/[.,;]+$/, "").trim();
  if (!text) return null;
  if (field === "poValue" || field === "piValue") {
    const hit = amountsIn(text)[0];
    if (!hit) return null;
    const value = cleanOverrideValue(field, hit.amount);
    return value == null ? null : { value, currency: hit.currency || undefined };
  }
  if (field === "totalCbm") {
    const n = /(\d+(?:\.\d+)?)/.exec(text);
    const value = n ? cleanOverrideValue(field, Number(n[1])) : null;
    return value == null ? null : { value };
  }
  if (field === "readyDate") {
    const d = futureDateIn(text, now);
    return d ? { value: d } : null;
  }
  if (field === "incoterm") {
    const m = INCOTERMS.exec(text);
    if (!m) return null;
    const value = cleanOverrideValue(field, text.replace(INCOTERMS, m[1]!.toUpperCase()));
    return value == null ? null : { value };
  }
  if (field === "currency") {
    const code = /\b([A-Za-z]{3})\b/.exec(text)?.[1];
    const word = /^(?:\$|dollars?)$/i.test(text) ? "USD" : /^(?:€|euros?)$/i.test(text) ? "EUR" : /^(?:₹|rupees?)$/i.test(text) ? "INR" : code;
    const value = word ? cleanOverrideValue(field, word) : null;
    return value == null ? null : { value };
  }
  const value = cleanOverrideValue(field, text);
  return value == null ? null : { value };
}

/** "move to booking", "stage to production", "close the deal". */
function stageIn(text: string): DealStage | null {
  if (/\bclose\s+(?:the\s+)?(?:deal|po|order)\b/i.test(text)) return "closed";
  const m = /\b(?:to|as|into|in)\s+(?:the\s+)?(?:stage\s+)?([a-z][a-z\s/&-]{2,30}?)(?:\s+stage)?\s*(?:$|[.,;]|\bfor\b|\bon\b|\bof\b)/i.exec(text);
  const hasStageVerb = /\bstage\b|\b(?:move|moved|push|shift|mark|put|set|change)\b/i.test(text);
  if (!m || !hasStageVerb) return null;
  const word = m[1]!.toLowerCase().trim();
  for (const [stage, re] of STAGE_WORDS) if (new RegExp(`^(?:the\\s+)?${re.source}$`, "i").test(word)) return stage;
  return null;
}

export function detectDealChange(raw: string, now = new Date()): ParsedDealChange | null {
  let text = raw.replace(/\s+/g, " ").trim();
  if (text.length < 10 || text.length > 1000) return null;
  const polite = POLITE.exec(text)?.[0] || "";
  const hadPolite = /(?:can|could|would)\s+you|please|pls|kindly/i.test(polite);
  text = text.slice(polite.length);
  if (hadPolite) text = text.replace(/\?$/, "");
  if (text.endsWith("?") || QUESTION_START.test(text)) return null;
  if (!VERB.test(text)) return null;

  // Find every field phrase; each one's value runs to the next field phrase (or the end).
  const starts: { field: OverrideField; at: number; end: number }[] = [];
  for (const [field, re] of FIELD_PHRASES) {
    const g = new RegExp(re.source, "gi");
    for (const m of text.matchAll(g)) {
      const at = m.index!;
      // The longer phrase already claimed this spot ("po value" before "value" or "buyer value").
      if (starts.some((s) => at >= s.at && at < s.end)) continue;
      starts.push({ field, at, end: at + m[0].length });
    }
  }
  starts.sort((a, b) => a.at - b.at);

  const changes: ParsedChange[] = [];
  const spans: [number, number][] = [];
  starts.forEach((s, i) => {
    const after = text.slice(s.end, starts[i + 1]?.at ?? text.length);
    const conn = CONNECTOR.exec(after);
    if (!conn) return;
    const body = after.slice(conn[0].length);
    const valueText = body.replace(/\s+(?:and|&)\s*$/i, "").replace(TAIL_REF, "");
    const v = valueFor(s.field, valueText, now);
    if (!v) return;
    if (!changes.some((c) => c.field === s.field)) changes.push({ field: s.field, value: v.value });
    // A money value that names its currency ("$12,000") sets the currency too, unless it was told.
    if (v.currency && !starts.some((x) => x.field === "currency") && !changes.some((c) => c.field === "currency")) changes.push({ field: "currency", value: v.currency });
    // Removed: the phrase, and the connector with its value. A reference between them ("of PO 9086") stays: it names the deal.
    const refEnd = REF_ONLY.exec(conn[0]) ? REF_ONLY.exec(conn[0])!.index + REF_ONLY.exec(conn[0])![0].length : 0;
    spans.push([s.at, s.end]);
    spans.push([s.end + refEnd, s.end + conn[0].length + valueText.length]);
  });

  // Remove the changed parts, then look for a stage in what is left.
  let rest = text;
  for (const [a, b] of [...spans].sort((x, y) => y[0] - x[0])) rest = rest.slice(0, a) + " " + rest.slice(b);
  const stage = stageIn(rest.trim());
  if (!changes.length && !stage) return null;

  const dealText = rest
    .replace(/\b(?:change|changed|set|update|correct|fix|revise|amend|edit|make|move|mark|put|push|shift|replace|please|pls|kindly|copilot|the|stage|to|as|into|and|it|its|for|on|of|in|with|that|this|deal)\b/gi, " ")
    .replace(stage ? new RegExp(`\\b${(STAGE_LABELS[stage] || "").split(/\W+/)[0]}\\b`, "i") : /$^/, " ")
    .replace(/[^\w\s@.&'#/-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return { changes, stage, note: raw.replace(/\s+/g, " ").trim().slice(0, 500), dealText };
}

const REF_ONLY = /\s+(?:of|for|on|in)\s+(?:the\s+)?(?:(?:po|order|deal)\s*(?:no\.?|number|#)?\s*)?[A-Za-z0-9][A-Za-z0-9/_-]*/i;
/** "PO value" … for the card and the record. */
export const CHANGE_LABELS: Record<OverrideField | "stage", string> = { ...OVERRIDE_LABELS, stage: "Stage" };

export const isOverrideStage = (v: string): v is DealStage => (ALL_STAGES as string[]).includes(v);
