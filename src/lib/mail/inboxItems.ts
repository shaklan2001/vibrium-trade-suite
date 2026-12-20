import type { ProcessedDealRow } from "@/lib/trade/processedDealMapper";
import { preferredStage } from "./agentStage";
import { partyRole, type ClassifyContext } from "./classify";
import { freshText, outcomeFor, parse } from "./inbox";
import { mailRef } from "./mailLink";
import type { InboxFile, InboxItem, InboxMessage, InboxOutcome } from "./inboxTypes";
import { AGENT_NAMES, cleanSubject, factsFor, firstName, templateDraft } from "./replyDraft";
import type { InboxMessageRow, MailConnectionRow, StoredAttachment } from "./types";

/**
 * Store rows → inbox conversations. One row per conversation: the newest mail
 * from the other side, the thread, what the stage agent found (when the deal
 * pipeline linked it to a deal) and a quick draft Copilot rewrites on open.
 */

const NOISE_SUBJECT =
  /^(automatic reply|auto(-|\s)?reply|out of office|undeliverable|delivery status notification|read:|accepted:|declined:|invitation:)/i;
const NOISE_SENDER = /no-?reply|noreply|mailer-daemon|postmaster|notification|newsletter/i;
const THREAD_CAP = 12;

type Mailbox = Pick<MailConnectionRow, "id" | "email" | "display_name">;

export type ItemContext = {
  mailboxes: Map<string, Mailbox>;
  classify: ClassifyContext;
  deals: Map<string, ProcessedDealRow>;
};

export function itemContext(mailboxes: Mailbox[], deals: ProcessedDealRow[]): ItemContext {
  return {
    mailboxes: new Map(mailboxes.map((m) => [m.id, m])),
    classify: { ownEmails: mailboxes.map((m) => m.email) },
    deals: new Map(deals.filter((d) => d.status === "completed").map((d) => [d.id, d])),
  };
}

function attachmentNames(row: InboxMessageRow) {
  const list = parse<StoredAttachment[]>(row.attachments_json, []);
  return list.filter((a) => a.name && !a.inline && !/^image\d+\./i.test(a.name)).map((a) => a.name);
}

const REASONS: Record<string, string> = {
  not_trade: "Skipped: the mail looked like non-trade mail",
  too_large: "Too large to store",
  inline: "Inline image",
  no_bucket: "Cloud storage is not configured",
};

function attachmentFiles(row: InboxMessageRow): InboxFile[] {
  const list = parse<StoredAttachment[]>(row.attachments_json, []);
  return list
    .filter((a) => a.name && !a.inline && !/^image\d+\./i.test(a.name))
    .map((a) => ({
      name: a.name,
      sha256: a.sha256,
      size: a.size,
      stored: Boolean(a.s3_key),
      reason: a.s3_key ? undefined : REASONS[a.skipped || ""] || (a.skipped ? "Upload failed" : "Not stored"),
    }));
}

function toMessage(row: InboxMessageRow, ctx: ItemContext): InboxMessage {
  const from = (row.from_email || "").toLowerCase();
  return {
    id: `${row.connection_id}|${row.provider_message_id}`,
    ref: mailRef(row.internet_message_id || row.provider_message_id),
    from,
    fromName: (row.from_name || "").replace(/["']/g, "").trim(),
    to: row.to_text || "",
    cc: row.cc_text || "",
    date: row.sent_at,
    subject: row.subject || "",
    body: freshText(row.body_text || "", row.subject || ""),
    attachments: attachmentNames(row),
    files: attachmentFiles(row),
    internal: ctx.classify.ownEmails?.includes(from) || partyRole(from, ctx.classify) === "internal",
  };
}

function signerOf(mailbox: Mailbox | undefined) {
  const name = (mailbox?.display_name || "").trim();
  if (name) return name.split(/\s+/)[0]!;
  return firstName("", mailbox?.email || "");
}

function generalDraft(latest: InboxMessage, subject: string, signer: string) {
  return [
    `Dear ${firstName(latest.fromName, latest.from)},`,
    "",
    `Thank you for your email regarding "${cleanSubject(subject)}".`,
    "",
    "We are looking into this and will revert shortly.",
    "",
    "Best regards,",
    signer,
    "Savvy Net Sourcing",
  ].join("\n");
}

/** `rows` = one conversation, oldest → newest. */
export function buildInboxItem(threadKey: string, rows: InboxMessageRow[], ctx: ItemContext): InboxItem | null {
  if (!rows.length) return null;
  const thread = rows.map((r) => toMessage(r, ctx));
  const externalIdx = thread.map((m) => !m.internal && Boolean(m.from)).lastIndexOf(true);
  // A mail the mailbox owner sent himself (Swinder's own mail in Swinder's mailbox) is never the one to
  // reply to: with no outside mail, take the newest from anyone else (a colleague), else none.
  const ownerOf = (i: number) => (ctx.mailboxes.get(rows[i]!.connection_id)?.email || "").toLowerCase();
  const fromOwner = (i: number) => Boolean(thread[i]!.from) && thread[i]!.from === ownerOf(i);
  const otherIdx = thread.map((m, i) => Boolean(m.from) && !fromOwner(i)).lastIndexOf(true);
  const latestIdx = externalIdx >= 0 ? externalIdx : otherIdx >= 0 ? otherIdx : thread.length - 1;
  const ownMailOnly = fromOwner(latestIdx);
  const latest = thread[latestIdx]!;
  const latestRow = rows[latestIdx]!;
  const repliedAfter = externalIdx >= 0 && thread.slice(externalIdx + 1).some((m) => m.internal);
  const mailbox = ctx.mailboxes.get(latestRow.connection_id);
  const signer = signerOf(mailbox);
  const subject = latest.subject || "(no subject)";

  const dealKey = [...rows].reverse().map((r) => r.deal_key).find((k) => k && ctx.deals.has(k)) || null;
  const deal = dealKey ? ctx.deals.get(dealKey)! : null;
  const slot = deal?.slot || null;
  const result = deal ? parse<Record<string, unknown>>(deal.result_json, {}) : {};
  const confidence = deal && typeof deal.confidence === "number" ? deal.confidence : null;
  const agentStage = typeof result.agent_stage === "string" ? result.agent_stage : null;

  let outcome: InboxOutcome;
  let note: string | null;
  if (deal) {
    ({ outcome, note } = outcomeFor(slot, result, confidence, latest, repliedAfter));
  } else if (NOISE_SUBJECT.test(subject) || NOISE_SENDER.test(latest.from)) {
    outcome = "fyi";
    note = "Automatic or notification mail — no reply needed.";
  } else if (repliedAfter) {
    outcome = "replied";
    note = "Your team already replied after this mail.";
  } else if (externalIdx < 0) {
    outcome = "waiting";
    note = "Last mail is from your side — waiting for their reply.";
  } else {
    outcome = "draft_ready";
    note = null;
  }

  if (ownMailOnly && (outcome === "draft_ready" || outcome === "needs_you")) {
    // Agents never draft a reply to the inbox owner's own mail.
    outcome = "waiting";
    note = "Last mail is your own — waiting for their reply.";
  }

  const wantsDraft = outcome === "draft_ready" || outcome === "needs_you";
  return {
    id: `${threadKey}`,
    subject,
    latest,
    thread: thread.slice(-THREAD_CAP),
    outcome,
    note,
    stage: deal
      ? preferredStage(deal.primary_stage || "other", { slot, stage: agentStage, confidence })
      : null,
    slot,
    agentName: (slot && AGENT_NAMES[slot]) || (deal ? "Stage worker" : "Vibrium Copilot"),
    agentId: deal?.agent_id || null,
    summary: deal ? deal.summary || (typeof result.summary === "string" ? result.summary : null) : null,
    confidence,
    facts: deal ? factsFor(slot, result) : [],
    poNumbers: deal ? parse<string[]>(deal.po_numbers, []).map(String) : [],
    signer,
    draft: wantsDraft
      ? {
          to: latest.from,
          toName: latest.fromName,
          subject: `Re: ${cleanSubject(subject)}`,
          body: deal ? templateDraft({ slot, result, latest, subject, signer }) : generalDraft(latest, subject, signer),
          by: "template",
        }
      : null,
    dealId: deal?.id || null,
    mailbox: {
      connectionId: latestRow.connection_id,
      mailboxEmail: mailbox?.email || "",
      mailboxName: mailbox?.display_name || null,
      messageId: latestRow.provider_message_id,
      internetMessageId: latestRow.internet_message_id,
      threadKey,
    },
  };
}
