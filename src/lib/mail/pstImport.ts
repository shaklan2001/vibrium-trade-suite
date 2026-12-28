/**
 * Outlook (PST) mail → raw RFC 822 mail the inbox sync understands.
 *
 *   Outlook .pst ──scripts/pst-extract/extract.py──▶ messages.jsonl + attachments/
 *        ──rowToEml()──▶ raw mail ──ingestRaw() (sync.ts)──▶ mail_messages + S3
 *
 * Used for mail the mail server no longer holds (Outlook downloads and removes it), so the
 * shared inbox still covers the full year. Server only.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import nodemailer from "nodemailer";

/** Builds the raw mail in memory; nothing is sent. */
const builder = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });

type Addr = { name?: string | null; email?: string | null };

/** One line of messages.jsonl, as extract.py writes it (fields used here). */
export type PstRow = {
  id: string;
  folder: string;
  subject?: string | null;
  sender_name?: string | null;
  sender_email?: string | null;
  display_to?: string | null;
  display_cc?: string | null;
  date?: string | null;
  message_id?: string | null;
  in_reply_to?: string | null;
  references?: string | null;
  from?: Addr[];
  to?: Addr[];
  cc?: Addr[];
  body_text?: string | null;
  body_html?: string | null;
  attachments?: {
    name?: string;
    path?: string;
    content_type?: string | null;
    content_id?: string | null;
    inline?: boolean;
    skipped?: boolean;
    error?: string;
  }[];
};

/** Folders that are not mail to show: junk, deleted, drafts, calendar, contacts, sync logs. */
const SKIP_FOLDER = /(junk|spam|deleted items|trash|drafts|outbox|calendar|contacts|tasks|notes|journal|sync issues|conflicts|local failures|server failures|rss|conversation history|recoverable items)/i;

export function skipFolder(folder: string) {
  return SKIP_FOLDER.test(folder || "");
}

/**
 * Provider id for an imported mail: `pst:<folder>:<hash>`. The folder part lets
 * folderForRef() tell sent from received; the hash keeps re-runs idempotent.
 */
export function pstRefId(row: PstRow) {
  const key = (row.message_id || "").trim() || row.id;
  const hash = createHash("sha1").update(key).digest("hex").slice(0, 24);
  // Outlook paths look like "Top of Outlook data file/Inbox"; keep only the last part.
  const leaf = (row.folder || "").split("/").filter(Boolean).pop() || "Inbox";
  return `pst:${encodeURIComponent(leaf)}:${hash}`;
}

function addresses(list: Addr[] | undefined, display: string | null | undefined) {
  const out = (list || [])
    .filter((a) => a.email && /@/.test(a.email))
    .map((a) => ({ name: (a.name || "").replace(/["<>]/g, "").trim(), address: a.email!.trim() }));
  if (out.length) return out;
  // Outlook often has only the display line ("Name; Other Name"): keep any addresses in it.
  return [...(display || "").matchAll(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g)].map((m) => ({ name: "", address: m[0] }));
}

const msgId = (v?: string | null) => {
  const t = (v || "").trim();
  if (!t) return undefined;
  return t.startsWith("<") ? t : `<${t}>`;
};

/** Build raw mail from one extracted row; attachments come from `<extractDir>/attachments/<path>`. */
export async function rowToEml(row: PstRow, extractDir: string): Promise<Buffer> {
  const from = addresses(row.from, null)[0] || (row.sender_email ? { name: row.sender_name || "", address: row.sender_email } : undefined);
  const attachments = [];
  for (const a of row.attachments || []) {
    if (!a.path || a.skipped || a.error) continue;
    const file = path.join(extractDir, "attachments", a.path);
    // The extract folder is trusted local output, but never read outside it.
    if (!file.startsWith(path.join(extractDir, "attachments") + path.sep)) continue;
    const content = await readFile(file).catch(() => null);
    if (!content) continue;
    attachments.push({
      filename: a.name || path.basename(a.path),
      content,
      contentType: a.content_type || undefined,
      cid: a.inline && a.content_id ? a.content_id.replace(/[<>]/g, "") : undefined,
      contentDisposition: (a.inline ? "inline" : "attachment") as "inline" | "attachment",
    });
  }
  const references = (row.references || "").match(/<[^>]+>/g) || undefined;
  const info = await builder.sendMail({
    from,
    to: addresses(row.to, row.display_to),
    cc: addresses(row.cc, row.display_cc),
    subject: row.subject || "",
    date: row.date ? new Date(row.date) : undefined,
    messageId: msgId(row.message_id),
    inReplyTo: msgId(row.in_reply_to),
    references,
    text: row.body_text || undefined,
    html: row.body_html || undefined,
    attachments,
    // Keep the Outlook date and ids as they are.
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return info.message as Buffer;
}
