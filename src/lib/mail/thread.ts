import type { MailFolder } from "./types";

/**
 * Conversation grouping for the shared inbox. Outlook-style: replies and
 * forwards share the subject once "Re:/Fw:" prefixes are stripped. The SQL
 * backfill in infra/trade-suite-rds-proxy/handler.py (_migrate_mail) uses the
 * same rule — keep them in step.
 */
export function threadKeyFor(subject: string | null | undefined, fallbackId: string) {
  const key = (subject || "")
    .trim()
    .replace(/^((re|fw|fwd|aw|sv)\s*:\s*)+/i, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  return key || fallbackId;
}

/** IMAP ref ids look like imap:<path>:<uidvalidity>:<uid>; the folder name says received or sent. */
export function folderForRef(refId: string): MailFolder {
  const path = decodeURIComponent(refId.split(":")[1] || "");
  // Sent folder ("INBOX.Sent", "Sent Items", …) is ours; INBOX and filed folders (Archive, per-supplier) are received mail.
  return /(^|[./])sent( items| messages| mail)?$/i.test(path) ? "sent" : "inbox";
}
