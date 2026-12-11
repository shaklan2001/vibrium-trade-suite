/**
 * The commission book: every commission sheet and commission invoice in the mail, read into
 * per-PO rows (commissionParse.ts) and kept in S3 next to the attachments:
 *
 *   {PREFIX}/_commission/book.v1.json
 *
 * Built from the threads that talk about commission (subject or agent summary), reading each
 * attachment's cached text layer (docStore). No agent runs: free to rebuild. Server only.
 */
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { invokeTradeSuiteRds } from "@/lib/rdsProxy";
import { ensureDocText, getDocText } from "@/lib/mail/docStore";
import { attachmentBucket } from "@/lib/mail/parse";
import { digestFromIngestPath } from "./ingestFiles";
import { parseCommissionText, type CommissionEntry } from "./commissionParse";
import type { EvidencePayload, ProcessedDealRow } from "./processedDealMapper";

const REGION = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "ap-south-1";
const PREFIX = (process.env.AWS_S3_PREFIX || "trade/pst-ingest").replace(/^\/+|\/+$/g, "");
const BOOK_KEY = `${PREFIX}/_commission/book.v1.json`;
const PAGE = 500;
const MAX_THREADS = 10_000;

/** Threads about commission: invoices, sheets, statements (not the "agency_commission" model tag). */
const COMMISSION_THREAD =
  /comm?iss?ion (invoice|payment|details|sheet|bill|statement|against)|comm?iss?ion against export|comisiones|comisi[oó]n|commission (inv|bil)/i;
const READABLE = /\.(pdf|xlsx?|xlsm|csv)$/i;

export type UnreadFile = { file: string; threadId: string; reason: string };

export type CommissionBook = {
  v: 1;
  builtAt: string;
  threads: number;
  filesRead: number;
  entries: CommissionEntry[];
  unread: UnreadFile[];
};

let s3: S3Client | null = null;
const client = () => (s3 ||= new S3Client({ region: REGION }));

async function rds<T>(payload: Record<string, unknown>): Promise<T> {
  const res = await invokeTradeSuiteRds<T>(payload);
  if (!res.success) throw new Error(res.error || `${String(payload.action)} failed`);
  return res.data as T;
}

async function storedKey(sha256: string): Promise<string | null> {
  const res = await client().send(
    new ListObjectsV2Command({ Bucket: attachmentBucket(), Prefix: `${PREFIX}/${sha256}`, MaxKeys: 5 }),
  );
  return (res.Contents || []).find((o) => o.Key && !o.Key.endsWith("/"))?.Key || null;
}

function evidenceOf(row: ProcessedDealRow): EvidencePayload {
  const raw = row.evidence_json as unknown;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as EvidencePayload;
    } catch {
      return {};
    }
  }
  return (raw as EvidencePayload) || {};
}

async function commissionThreads(): Promise<ProcessedDealRow[]> {
  const out: ProcessedDealRow[] = [];
  for (let offset = 0; offset < MAX_THREADS; offset += PAGE) {
    const rows = await rds<ProcessedDealRow[]>({ action: "list_deals", limit: PAGE, offset });
    for (const r of rows) {
      const text = `${r.subject || ""}\n${(r as { search_text?: string }).search_text || ""}`;
      if (COMMISSION_THREAD.test(text)) out.push(r);
    }
    if (rows.length < PAGE) break;
  }
  return out;
}

/** Text of one attachment: cached, else extracted from the stored file (and cached). */
async function textOf(name: string, sha256: string) {
  const cached = await getDocText(sha256).catch(() => null);
  if (cached) return cached;
  const s3Key = await storedKey(sha256).catch(() => null);
  if (!s3Key) return null;
  return ensureDocText({ name, sha256, s3_key: s3Key }).catch(() => null);
}

/** Read every commission file in the mail into the book and store it. */
export async function buildCommissionBook(): Promise<CommissionBook> {
  const threads = await commissionThreads();
  const entries: CommissionEntry[] = [];
  const unread: UnreadFile[] = [];
  const seenFile = new Set<string>();
  let filesRead = 0;

  for (const t of threads) {
    const row = await rds<ProcessedDealRow>({ action: "get_evidence", id: t.id }).catch(() => null);
    if (!row) continue;
    for (const m of evidenceOf(row).messages || []) {
      for (const a of m.attachments || []) {
        const name = a.name || "";
        const sha256 = digestFromIngestPath(a.path) || "";
        if (!name || !READABLE.test(name)) continue;
        if (!sha256) {
          unread.push({ file: name, threadId: t.id, reason: "not stored" });
          continue;
        }
        if (seenFile.has(sha256)) continue;
        seenFile.add(sha256);
        const doc = await textOf(name, sha256);
        if (!doc) {
          unread.push({ file: name, threadId: t.id, reason: "file was never uploaded" });
          continue;
        }
        if (doc.status !== "ok") {
          unread.push({ file: name, threadId: t.id, reason: doc.status === "empty" ? "scanned, no text" : doc.status });
          continue;
        }
        filesRead += 1;
        for (const r of parseCommissionText(name, doc.text)) {
          entries.push({ ...r, file: name, sha256, threadId: t.id, sentAt: m.date || null });
        }
      }
    }
  }

  // One row per PO and kind: the latest file wins (a revised sheet replaces the earlier one).
  const latest = new Map<string, CommissionEntry>();
  for (const e of entries) {
    const k = `${e.poKey}|${e.kind}|${e.payer || ""}`;
    const prev = latest.get(k);
    if (!prev || (e.sentAt || "") >= (prev.sentAt || "")) latest.set(k, e);
  }

  const book: CommissionBook = {
    v: 1,
    builtAt: new Date().toISOString(),
    threads: threads.length,
    filesRead,
    entries: [...latest.values()],
    unread,
  };
  await client().send(
    new PutObjectCommand({
      Bucket: attachmentBucket(),
      Key: BOOK_KEY,
      Body: JSON.stringify(book),
      ContentType: "application/json",
    }),
  );
  return book;
}

export async function readCommissionBook(): Promise<CommissionBook | null> {
  try {
    const res = await client().send(new GetObjectCommand({ Bucket: attachmentBucket(), Key: BOOK_KEY }));
    return JSON.parse(Buffer.from(await res.Body!.transformToByteArray()).toString("utf8")) as CommissionBook;
  } catch (err) {
    if ((err as { name?: string }).name === "NoSuchKey") return null;
    throw err;
  }
}
