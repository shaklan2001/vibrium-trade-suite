/**
 * Container & CBM checks for a deal (src/lib/trade/containerCheck.ts) over its mails of the last
 * year, the text of their attachments and its PO / PI, plus what people did about each finding:
 *
 *   open        found, nobody has looked
 *   escalated   sent to someone to decide (name + why)
 *   ok          a checker confirmed the figures are right after all
 *   corrected   it was wrong; the corrected figure and who fixed it are kept
 *
 * Reviews are stored per finding (mail_records kind "check_review", id = deal id + finding id), so a
 * finding keeps its review however often the checks run. Server only.
 */
import { docTextsFor, type StoredFile } from "@/lib/mail/docStore";
import { isBounceMessage } from "@/lib/mail/bounce";
import { freshText } from "@/lib/mail/inbox";
import { mailHref } from "@/lib/mail/mailLink";
import { getMailStore, mailStoreConfigured } from "@/lib/mail/store";
import type { Deal } from "@/types/trade";
import { checkDocuments, checkPlanConflict, checkSource, type CheckSource, type ContainerFlag, type DocCbm } from "./containerCheck";

export type CheckReviewStatus = "open" | "escalated" | "ok" | "corrected";

export type CheckReview = {
  status: Exclude<CheckReviewStatus, "open">;
  by: string;
  at: string;
  note: string | null;
  /** Escalated to (a name or email). */
  to: string | null;
  /** The figure after correction ("2 x 40' HC", "65.2 CBM"). */
  corrected: string | null;
  /** Earlier steps (an escalation before it was corrected…), oldest first. */
  history: { status: CheckReview["status"]; by: string; at: string; note: string | null; to: string | null }[];
};

export type DealCheck = ContainerFlag & { status: CheckReviewStatus; review: CheckReview | null };

const YEAR = 365 * 86_400_000;
const reviewId = (dealId: string, flagId: string) => `${dealId}#${flagId}`.slice(0, 300);
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

export class CheckError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** The deal's mails (last year, newest last) and their attachments' text, as check sources. */
async function sourcesFor(deal: Deal): Promise<CheckSource[]> {
  if (!deal.mailboxSourceId || !mailStoreConfigured()) return [];
  const cutoff = Date.now() - YEAR;
  const rows = (await getMailStore().messagesForDeal(deal.mailboxSourceId, 80)).filter(
    (m) => (Date.parse(m.sent_at || "") || 0) >= cutoff && !isBounceMessage({ from: m.from_email, subject: m.subject }),
  );
  const seen = new Set<string>();
  const mails: CheckSource[] = [];
  const files: { f: StoredFile; date: string | null; href: string }[] = [];
  for (const m of rows) {
    const id = m.internet_message_id || m.provider_message_id;
    if (seen.has(id)) continue;
    seen.add(id);
    const href = mailHref(deal, id);
    const who = m.from_name || m.from_email || "someone";
    // Only what this mail adds: the quoted thread below it was checked with the mail it came from.
    mails.push({ key: `mail:${id}`, label: `Mail from ${who}: ${(m.subject || "(no subject)").slice(0, 80)}`, date: m.sent_at, href, text: `${m.subject || ""}\n${freshText(m.body_text || "", m.subject || "")}` });
    for (const f of (m.attachments_json || []) as StoredFile[]) files.push({ f, date: m.sent_at, href });
  }
  // Newest files first; only text already read (no extraction here).
  files.reverse();
  const texts = await docTextsFor(
    files.map((x) => x.f),
    12,
  ).catch(() => []);
  const docs: CheckSource[] = texts.map((d) => {
    const at = files.find((x) => x.f.name === d.name);
    return { key: `doc:${d.name}`, label: `File ${d.name}`, date: at?.date ?? null, href: at?.href ?? null, text: d.text };
  });
  return [...mails, ...docs];
}

function docCbms(deal: Deal): DocCbm[] {
  const docs = deal.commercialDocs?.length ? deal.commercialDocs : [deal.po, deal.pi].filter((d): d is NonNullable<typeof d> => Boolean(d));
  const seen = new Set<string>();
  return docs
    .filter((d) => d.side !== "freight")
    .map((d) => ({
      label: `${d.docType === "po" ? "PO" : "PI"} ${d.docNumber || d.fileName || ""}`.trim(),
      key: `cdoc:${d.docNumber || d.fileName || d.docType}`,
      kind: d.docType,
      date: d.sentAt || null,
      totalCbm: d.totalCbm && d.totalCbm > 0 ? d.totalCbm : null,
      lineCbm: (d.lines || []).map((l) => l.cbm || 0),
    }))
    .filter((d) => (d.totalCbm || d.lineCbm.some((n) => n > 0)) && !seen.has(d.key) && seen.add(d.key));
}

/** All findings for a deal, with their reviews. Errors first, open before reviewed, newest first. */
export async function containerChecksForDeal(deal: Deal): Promise<DealCheck[]> {
  const sources = await sourcesFor(deal);
  const latestPlan = [...sources].reverse().find((s) => s.key.startsWith("mail:") && /\b\d+\s*(x|×|\*)\s*(20|40|45)/i.test(s.text)) || null;
  const flags = [...sources.flatMap(checkSource), ...checkDocuments(docCbms(deal)), ...checkPlanConflict(deal.booking?.equipment, latestPlan)];
  // The same finding in several mails: keep the newest mail that says it.
  const newest = new Map<string, ContainerFlag>();
  for (const f of flags) {
    const prev = newest.get(f.id);
    if (!prev || (f.source.date || "") >= (prev.source.date || "")) newest.set(f.id, f);
  }
  const unique = [...newest.values()];
  const reviews = mailStoreConfigured()
    ? await getMailStore()
        .listRecords({ kind: "check_review", dealKey: deal.id, limit: 500 })
        .catch(() => [])
    : [];
  const byId = new Map(reviews.map((r) => [r.id, r.data as unknown as CheckReview]));
  const rank = (c: DealCheck) => (c.status === "open" || c.status === "escalated" ? 0 : 2) + (c.severity === "error" ? 0 : 1);
  return unique
    .map((f) => {
      const stored = byId.get(reviewId(deal.id, f.id));
      // A reopened finding keeps an empty record.
      const review = stored?.status ? stored : null;
      const status: CheckReviewStatus = review?.status ?? "open";
      return { ...f, status, review };
    })
    .sort((a, b) => rank(a) - rank(b) || (b.source.date || "").localeCompare(a.source.date || ""));
}

/**
 * Record what a person did about a finding:
 *   escalate  { to, note? }        hand it to someone to decide
 *   ok        { note? }            checked: the figures are right
 *   correct   { corrected, note? } it was wrong; this is the right figure
 *   reopen    {}                   undo the review
 */
export async function reviewCheck(deal: Deal, body: Record<string, unknown>): Promise<CheckReview | null> {
  if (!mailStoreConfigured()) throw new CheckError("No database is connected.", 503);
  const flagId = clean(body.flagId, 120);
  if (!/^[a-z_]+-[a-z0-9]+$/.test(flagId)) throw new CheckError("Unknown finding.", 400);
  const action = body.action;
  const by = clean(body.by, 80);
  if (!by && action !== "reopen") throw new CheckError("Add your name so the team knows who checked it.", 400);
  const note = clean(body.note, 500) || null;
  const store = getMailStore();
  const id = reviewId(deal.id, flagId);
  const prev = (await store.listRecords({ kind: "check_review", dealKey: deal.id, limit: 500 })).find((r) => r.id === id)?.data as CheckReview | undefined;
  if (action === "reopen") {
    await store.upsertRecords([{ kind: "check_review", id, dealKey: deal.id, data: {}, createdAt: new Date().toISOString() }]);
    return null;
  }
  const status = action === "escalate" ? "escalated" : action === "ok" ? "ok" : action === "correct" ? "corrected" : null;
  if (!status) throw new CheckError("Unknown action.", 400);
  const to = status === "escalated" ? clean(body.to, 120) : null;
  if (status === "escalated" && !to) throw new CheckError("Say who it is escalated to.", 400);
  const corrected = status === "corrected" ? clean(body.corrected, 200) : null;
  if (status === "corrected" && !corrected) throw new CheckError("Write the corrected figure.", 400);
  const history = prev?.status ? [...(prev.history || []), { status: prev.status, by: prev.by, at: prev.at, note: prev.note, to: prev.to }] : [];
  const review: CheckReview = { status, by, at: new Date().toISOString(), note, to, corrected, history: history.slice(-10) };
  await store.upsertRecords([{ kind: "check_review", id, dealKey: deal.id, owner: to, data: review as unknown as Record<string, unknown>, createdAt: new Date().toISOString() }]);
  return review;
}
