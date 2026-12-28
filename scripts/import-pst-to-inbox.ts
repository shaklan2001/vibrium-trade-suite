/**
 * Import an Outlook (PST) export into the shared inbox, for mail the mail server no longer has
 * (Outlook downloads it and removes it from the server). Imported mail is stored exactly like
 * synced mail: same classification, threading, S3 upload of every file, document text.
 *
 *   1. Extract the PST (once per file; see scripts/pst-extract/extract.py):
 *        scripts/pst-extract/.venv/bin/python scripts/pst-extract/extract.py --file "docs/pst_files/<name>.pst"
 *      → data/pst_extract/<slug>/messages.jsonl + attachments/
 *   2. Check what would be imported (writes nothing):
 *        npx tsx --env-file=.env.local scripts/import-pst-to-inbox.ts --extract data/pst_extract/<slug> --mailbox <email> --dry-run
 *   3. Import:
 *        npx tsx --env-file=.env.local scripts/import-pst-to-inbox.ts --extract data/pst_extract/<slug> --mailbox <email>
 *
 * Options:
 *   --since 2026-01-01   oldest mail to import (default: 1 Jan of the year a year ago, i.e. the full year)
 *   --until <ISO date>   newest mail to import (default: the oldest mail already synced for this mailbox,
 *                        so the import fills the gap and never duplicates synced mail)
 *   --limit N            stop after N imported mails (smoke test)
 *   --no-deal-jobs       store the mail but do not queue the deal agents for it
 *
 * Steps for each person (Outlook export): scripts/pst-extract/IMPORT-TO-INBOX.md
 *
 * Safe to re-run: each mail has a fixed id (pst:<folder>:<hash>), already-imported mail is skipped.
 */
import { createReadStream } from "node:fs";
import { access } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { parseRawMail } from "../src/lib/mail/parse";
import { pstRefId, rowToEml, skipFolder, type PstRow } from "../src/lib/mail/pstImport";
import { getMailStore } from "../src/lib/mail/store";
import { ingestRaw, type IngestEnv } from "../src/lib/mail/sync";
import { paymentReaderId, queueNewPayments, type PaymentRow } from "../src/lib/mail/paymentJobs";
import { folderForRef } from "../src/lib/mail/thread";
import type { StoredMailMessage } from "../src/lib/mail/types";

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

async function* rows(file: string): AsyncGenerator<PstRow> {
  const rl = readline.createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    try {
      yield JSON.parse(line) as PstRow;
    } catch {
      // a half-written last line from an interrupted extract
    }
  }
}

/** Oldest mail already stored for this mailbox (from the inbox pages). */
async function oldestStored(connectionId: string) {
  const store = getMailStore();
  let oldest: string | null = null;
  let before: { at: string; key: string } | null = null;
  for (;;) {
    const page = await store.inboxPage({ connectionIds: [connectionId], limit: 100, before });
    for (const m of page.messages) if (m.sent_at && (!oldest || m.sent_at < oldest)) oldest = m.sent_at;
    const last = page.threads[page.threads.length - 1];
    if (!page.has_more || !last) break;
    before = { at: last.last_at, key: last.thread_key };
  }
  return oldest;
}

async function main() {
  const extract = path.resolve(arg("extract") || "");
  const email = (arg("mailbox") || "").toLowerCase();
  const dry = flag("dry-run");
  const limit = Number(arg("limit")) || Infinity;
  if (!arg("extract") || !email) throw new Error("--extract <data/pst_extract/slug> and --mailbox <email> are required");
  const jsonl = path.join(extract, "messages.jsonl");
  await access(jsonl).catch(() => {
    throw new Error(`${jsonl} not found: extract the PST first (scripts/pst-extract/extract.py)`);
  });

  const store = getMailStore();
  const all = await store.listConnections();
  const conn = all.find((c) => c.email.toLowerCase() === email);
  if (!conn) throw new Error(`${email} is not a connected mailbox (connect it on Email connections first)`);

  const yearAgo = new Date();
  yearAgo.setUTCFullYear(yearAgo.getUTCFullYear() - 1);
  const since = new Date(arg("since") || `${yearAgo.getUTCFullYear() + (yearAgo.getUTCMonth() === 11 ? 1 : 0)}-01-01T00:00:00Z`);
  const until = new Date(arg("until") || (await oldestStored(conn.id)) || new Date().toISOString());
  console.log(`${email}: importing mail from ${since.toISOString().slice(0, 10)} up to ${until.toISOString()} ${dry ? "(dry run, nothing written)" : ""}`);

  const pending: StoredMailMessage[] = [];
  const payments: PaymentRow[] = [];
  const env: IngestEnv = {
    conn,
    store,
    ctx: { ownEmails: all.map((c) => c.email) },
    threadMap: new Map(),
    pending,
    payments,
    touched: new Set(),
    stats: { ingested: 0, noise: 0 },
  };
  const counts = { read: 0, skippedFolder: 0, outOfRange: 0, already: 0, imported: 0, errors: 0, files: 0 };
  const byMonth: Record<string, number> = {};
  const byFolder: Record<string, number> = {};

  const flush = async () => {
    if (dry) return;
    if (payments.length && paymentReaderId()) await queueNewPayments(store, payments.splice(0)).catch((e) => console.warn("payments", e));
    if (pending.length) await store.insertMessages(pending.splice(0));
  };

  // Mail in batches: one "already imported?" query per 50.
  let batch: PstRow[] = [];
  const runBatch = async () => {
    const ids = batch.map(pstRefId);
    const known = new Set(dry ? [] : await store.knownMessageIds(conn.id, ids));
    for (const [i, row] of batch.entries()) {
      if (counts.imported >= limit) break;
      const refId = ids[i]!;
      if (known.has(refId)) {
        counts.already += 1;
        continue;
      }
      try {
        const raw = await rowToEml(row, extract);
        const month = (row.date || "").slice(0, 7);
        byMonth[month] = (byMonth[month] || 0) + 1;
        const where = folderForRef(refId);
        byFolder[where] = (byFolder[where] || 0) + 1;
        if (dry) {
          const mail = await parseRawMail(raw);
          counts.files += mail.attachments.length;
        } else {
          await ingestRaw(raw, refId, env);
          if (pending.length >= 20) await flush();
        }
        counts.imported += 1;
      } catch (err) {
        counts.errors += 1;
        console.warn(`  could not import "${row.subject || row.id}": ${err instanceof Error ? err.message : err}`);
      }
    }
    batch = [];
    process.stdout.write(`\r  read ${counts.read}  imported ${counts.imported}  already there ${counts.already}  errors ${counts.errors}   `);
  };

  for await (const row of rows(jsonl)) {
    counts.read += 1;
    if (skipFolder(row.folder)) {
      counts.skippedFolder += 1;
      continue;
    }
    const at = row.date ? new Date(row.date) : null;
    if (!at || Number.isNaN(at.getTime()) || at < since || at >= until) {
      counts.outOfRange += 1;
      continue;
    }
    batch.push(row);
    if (batch.length >= 50) await runBatch();
    if (counts.imported >= limit) break;
  }
  if (batch.length) await runBatch();
  await flush();
  if (!dry && !flag("no-deal-jobs") && env.touched.size) await store.markJobsDirty([...env.touched]);

  console.log("\n");
  console.log({ ...counts, deals: env.touched.size, ingested: env.stats.ingested, noise: env.stats.noise });
  console.log("by month:", Object.entries(byMonth).sort().map(([m, n]) => `${m}:${n}`).join("  "));
  console.log("received / sent:", byFolder);
  if (dry) console.log("Dry run: nothing was written. Run again without --dry-run to import.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
