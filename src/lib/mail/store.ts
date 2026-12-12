import { getSql } from "@/lib/db";
import { invokeTradeSuiteRds, isRdsProxyEnabled } from "@/lib/rdsProxy";
import type { ProcessedDealRow } from "@/lib/trade/processedDealMapper";
import type { DraftLogInsert, DraftLogRow, EditLevel } from "./draftLog";
import type { PaymentRow } from "./paymentJobs";
import type {
  InboxMessageRow,
  InboxPage,
  MailConnectionRow,
  MailConnectionStats,
  MailDealJob,
  MailMessageSummary,
  StoredMailMessage,
} from "./types";

/**
 * Persistence for live mailbox sync. Two backends, same contract:
 *  - rds-proxy: actions on the trade-suite-rds-proxy Lambda (schema trade_suite)
 *  - Neon: direct SQL via DATABASE_URL
 * Tables: mail_connections, mail_messages, mail_deal_jobs (+ existing processed_deals).
 */

export type ProcessedDealUpsert = {
  id: string;
  po_numbers: string[];
  subject: string | null;
  primary_stage: string | null;
  slot: string | null;
  agent_id: string | null;
  execution_id: string | null;
  status: string;
  summary: string | null;
  confidence: number | null;
  date_start: string | null;
  date_end: string | null;
  message_count: number;
  doc_count: number;
  parties_json: Record<string, string[]>;
  result_json: unknown;
  error: string | null;
  processed_at: string;
  cost_usd: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  commercial_model: string;
  evidence_json: unknown;
  document_name: string | null;
  document_url: string | null;
};

export type JobUpdate = Partial<
  Pick<
    MailDealJob,
    | "status"
    | "dirty"
    | "execution_id"
    | "agent_id"
    | "slot"
    | "pack_json"
    | "attempts"
    | "last_error"
    | "started_at"
  >
>;

export type MailRecordKind = "deal_note" | "next_action" | "next_action_log" | "notification" | "quote_use" | "bank_line" | "deal_update" | "persona" | "deal_owner" | "check_review" | "deal_override" | "payment_override" | "order_step";

export type MailRecordInput = {
  kind: MailRecordKind;
  id: string;
  dealKey?: string | null;
  owner?: string | null;
  data: Record<string, unknown>;
  createdAt?: string;
};

export type MailRecord = Required<Pick<MailRecordInput, "kind" | "id" | "data">> & {
  dealKey: string | null;
  owner: string | null;
  createdAt: string;
  updatedAt: string;
};

type MailRecordDbRow = {
  kind: MailRecordKind;
  id: string;
  deal_key: string | null;
  owner: string | null;
  data: unknown;
  created_at: string;
  updated_at: string;
};

function recordFromDb(r: MailRecordDbRow): MailRecord {
  const data = typeof r.data === "string" ? (JSON.parse(r.data) as Record<string, unknown>) : ((r.data || {}) as Record<string, unknown>);
  return {
    kind: r.kind,
    id: r.id,
    dealKey: r.deal_key,
    owner: r.owner,
    data,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

function recordToDb(r: MailRecordInput) {
  return {
    kind: r.kind,
    id: r.id,
    deal_key: r.dealKey ?? null,
    owner: r.owner ?? null,
    data: r.data,
    created_at: r.createdAt ?? null,
  };
}

export interface MailStore {
  listConnections(): Promise<MailConnectionRow[]>;
  getConnection(id: string): Promise<MailConnectionRow | null>;
  saveConnection(row: MailConnectionRow): Promise<void>;
  deleteConnection(id: string): Promise<void>;
  /** Atomic per-connection sync lock; true when acquired. */
  acquireLock(id: string, seconds: number): Promise<boolean>;
  releaseLock(id: string): Promise<void>;
  knownMessageIds(connectionId: string, ids: string[]): Promise<string[]>;
  insertMessages(rows: StoredMailMessage[]): Promise<void>;
  /** internet Message-ID → deal_key, across every connection. */
  dealKeysForMessageIds(ids: string[]): Promise<Record<string, string>>;
  messagesForDeal(dealKey: string, limit: number): Promise<StoredMailMessage[]>;
  recentMessages(opts: {
    connectionId?: string;
    limit: number;
  }): Promise<MailMessageSummary[]>;
  connectionStats(): Promise<Record<string, MailConnectionStats>>;
  markJobsDirty(dealKeys: string[]): Promise<void>;
  claimJobs(limit: number): Promise<MailDealJob[]>;
  runningJobs(limit: number): Promise<MailDealJob[]>;
  jobCounts(): Promise<Record<string, number>>;
  updateJob(dealKey: string, update: JobUpdate): Promise<void>;
  getProcessedDeal(id: string): Promise<ProcessedDealRow | null>;
  upsertProcessedDeal(row: ProcessedDealUpsert): Promise<void>;
  /** Newest deals in the book (no evidence), for the agent inbox. */
  recentDeals(limit: number): Promise<ProcessedDealRow[]>;
  /** Specific deals (no evidence) — enriches inbox rows with what the stage agent found. */
  dealsByIds(ids: string[]): Promise<ProcessedDealRow[]>;
  /** One keyset-paged page of conversations across the given mailboxes. */
  inboxPage(opts: InboxPageQuery): Promise<InboxPage>;
  /** One conversation, copies deduped, oldest → newest, full bodies. */
  threadMessages(opts: { connectionIds: string[]; threadKey: string; limit: number }): Promise<InboxMessageRow[]>;
  /** Reply accuracy: log an AI draft shown in the Inbox. */
  logDraft(row: DraftLogInsert): Promise<void>;
  getDraft(id: string): Promise<DraftLogRow | null>;
  /** Attach the reply actually sent (first send wins); false when the draft id is unknown or already sent. */
  recordDraftSent(id: string, sent: { body: string; similarity: number; editLevel: EditLevel }): Promise<boolean>;
  listDrafts(opts: { limit: number; since?: string | null }): Promise<DraftLogRow[]>;
  /** Deal keys that have mail in a connected mailbox (openable in the inbox). */
  liveDealKeys(): Promise<string[]>;
  /** Payment ledger (mail_payments): insert or replace rows. */
  upsertPayments(rows: PaymentRow[]): Promise<void>;
  listPayments(opts: { status?: PaymentRow["status"]; ids?: string[]; limit: number }): Promise<PaymentRow[]>;
  /** Small typed records (mail_records): deal notes, next actions, notifications. */
  upsertRecords(rows: MailRecordInput[]): Promise<void>;
  listRecords(opts: { kind: MailRecordKind; dealKey?: string; owner?: string; since?: string | null; limit: number }): Promise<MailRecord[]>;
}

type PaymentDbRow = Record<string, unknown>;

function paymentToDb(r: PaymentRow): PaymentDbRow {
  return {
    id: r.id,
    deal_key: r.dealKey,
    connection_id: r.connectionId,
    mailbox: r.mailbox,
    subject: r.subject,
    from_text: r.from,
    to_text: r.to,
    cc_text: r.cc,
    mail_date: r.mailDate,
    attachment: r.attachment,
    status: r.status,
    execution_id: r.executionId,
    kind: r.kind,
    side: r.side,
    payer: r.payer,
    payee: r.payee,
    amount: r.amount,
    currency: r.currency,
    value_date: r.valueDate,
    reference: r.reference,
    allocations_json: r.allocations,
    summary: r.summary,
    confidence: r.confidence,
    error: r.error,
    input_json: r.input,
    updated_at: r.updatedAt,
  };
}

function paymentFromDb(d: PaymentDbRow): PaymentRow {
  const s = (k: string) => (d[k] == null ? null : String(d[k]));
  const n = (k: string) => (d[k] == null || d[k] === "" ? null : Number(d[k]));
  const iso = (k: string) => (d[k] ? new Date(String(d[k])).toISOString() : null);
  function json<T>(k: string, fallback: T): T {
    const v = d[k];
    if (v == null) return fallback;
    if (typeof v === "string") {
      try {
        return JSON.parse(v) as T;
      } catch {
        return fallback;
      }
    }
    return v as T;
  }
  return {
    id: String(d.id),
    dealKey: s("deal_key"),
    connectionId: s("connection_id") || "",
    mailbox: s("mailbox") || "",
    subject: s("subject") || "",
    from: s("from_text") || "",
    to: s("to_text") || "",
    cc: s("cc_text") || "",
    mailDate: iso("mail_date") || "",
    attachment: s("attachment"),
    status: (s("status") || "pending") as PaymentRow["status"],
    executionId: s("execution_id"),
    kind: s("kind") as PaymentRow["kind"],
    side: s("side") as PaymentRow["side"],
    payer: s("payer"),
    payee: s("payee"),
    amount: n("amount"),
    currency: s("currency"),
    valueDate: s("value_date")?.slice(0, 10) || null,
    reference: s("reference"),
    allocations: json("allocations_json", [] as PaymentRow["allocations"]),
    summary: s("summary"),
    confidence: n("confidence"),
    error: s("error"),
    updatedAt: iso("updated_at") || new Date().toISOString(),
    input: json("input_json", null as PaymentRow["input"]),
  };
}

export type InboxPageQuery = {
  connectionIds: string[];
  limit: number;
  q?: string;
  /** Cursor: the last row of the previous page. */
  before?: { at: string; key: string } | null;
};

/* ------------------------------------------------------------------ */
/* RDS proxy backend                                                   */
/* ------------------------------------------------------------------ */

async function rds<T>(action: string, payload: Record<string, unknown> = {}) {
  const res = await invokeTradeSuiteRds<T>({ action, ...payload });
  if (!res.success) throw new Error(res.error || `${action} failed`);
  return res.data as T;
}

const rdsStore: MailStore = {
  listConnections: () => rds<MailConnectionRow[]>("mail_list_connections"),
  async getConnection(id) {
    return (await rds<MailConnectionRow | null>("mail_get_connection", { id })) ?? null;
  },
  async saveConnection(row) {
    await rds("mail_save_connection", { row });
  },
  async deleteConnection(id) {
    await rds("mail_delete_connection", { id });
  },
  async acquireLock(id, seconds) {
    const data = await rds<{ acquired: boolean }>("mail_acquire_lock", {
      id,
      seconds,
    });
    return Boolean(data?.acquired);
  },
  async releaseLock(id) {
    await rds("mail_release_lock", { id });
  },
  async knownMessageIds(connectionId, ids) {
    if (!ids.length) return [];
    const out: string[] = [];
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = await rds<string[]>("mail_known_ids", {
        connection_id: connectionId,
        ids: ids.slice(i, i + 500),
      });
      out.push(...(chunk || []));
    }
    return out;
  },
  async insertMessages(rows) {
    // Lambda payload cap is 6 MB; bodies are clipped to 20k chars.
    for (let i = 0; i < rows.length; i += 25) {
      await rds("mail_insert_messages", { rows: rows.slice(i, i + 25) });
    }
  },
  async dealKeysForMessageIds(ids) {
    if (!ids.length) return {};
    return (await rds<Record<string, string>>("mail_deal_keys", { ids })) || {};
  },
  async messagesForDeal(dealKey, limit) {
    return (
      (await rds<StoredMailMessage[]>("mail_messages_for_deal", {
        deal_key: dealKey,
        limit,
      })) || []
    );
  },
  async recentMessages({ connectionId, limit }) {
    return (
      (await rds<MailMessageSummary[]>("mail_recent_messages", {
        connection_id: connectionId,
        limit,
      })) || []
    );
  },
  async connectionStats() {
    return (
      (await rds<Record<string, MailConnectionStats>>("mail_connection_stats")) ||
      {}
    );
  },
  async markJobsDirty(dealKeys) {
    if (!dealKeys.length) return;
    await rds("mail_jobs_mark_dirty", { deal_keys: dealKeys });
  },
  async claimJobs(limit) {
    return (await rds<MailDealJob[]>("mail_jobs_claim", { limit })) || [];
  },
  async runningJobs(limit) {
    return (await rds<MailDealJob[]>("mail_jobs_running", { limit })) || [];
  },
  async jobCounts() {
    return (await rds<Record<string, number>>("mail_jobs_counts")) || {};
  },
  async updateJob(dealKey, update) {
    await rds("mail_job_update", { deal_key: dealKey, update });
  },
  async getProcessedDeal(id) {
    const res = await invokeTradeSuiteRds<ProcessedDealRow>({
      action: "get_evidence",
      id,
    });
    if (!res.success) {
      if (res.error === "Not found") return null;
      throw new Error(res.error || "get_evidence failed");
    }
    return res.data ?? null;
  },
  async upsertProcessedDeal(row) {
    await rds("upsert_deals", { rows: [row] });
  },
  async recentDeals(limit) {
    return (await rds<ProcessedDealRow[]>("list_deals", { limit })) || [];
  },
  async dealsByIds(ids) {
    if (!ids.length) return [];
    return (await rds<ProcessedDealRow[]>("list_deals", { ids: ids.slice(0, 200), limit: 200 })) || [];
  },
  async inboxPage({ connectionIds, limit, q, before }) {
    return (
      (await rds<InboxPage>("mail_inbox_threads", {
        connection_ids: connectionIds,
        limit,
        q: q || undefined,
        before_at: before?.at,
        before_key: before?.key,
      })) || { threads: [], messages: [], has_more: false }
    );
  },
  async threadMessages({ connectionIds, threadKey, limit }) {
    const rows =
      (await rds<InboxMessageRow[]>("mail_thread_messages", {
        connection_ids: connectionIds,
        thread_key: threadKey,
        limit,
      })) || [];
    return rows.reverse();
  },
  async logDraft(row) {
    await rds("mail_draft_log", { row });
  },
  async getDraft(id) {
    return (await rds<DraftLogRow | null>("mail_draft_get", { id })) ?? null;
  },
  async recordDraftSent(id, sent) {
    const data = await rds<{ updated: number }>("mail_draft_sent", {
      id,
      sent_body: sent.body,
      similarity: sent.similarity,
      edit_level: sent.editLevel,
    });
    return Boolean(data?.updated);
  },
  async listDrafts({ limit, since }) {
    return (await rds<DraftLogRow[]>("mail_draft_list", { limit, since: since || null })) || [];
  },
  async upsertPayments(rows) {
    for (let i = 0; i < rows.length; i += 100) {
      await rds("mail_payments_upsert", { rows: rows.slice(i, i + 100).map(paymentToDb) });
    }
  },
  async listPayments({ status, ids, limit }) {
    const rows = (await rds<PaymentDbRow[]>("mail_payments_list", { status: status || null, ids: ids || null, limit })) || [];
    return rows.map(paymentFromDb);
  },
  async upsertRecords(rows) {
    for (let i = 0; i < rows.length; i += 100) {
      await rds("mail_records_upsert", { rows: rows.slice(i, i + 100).map(recordToDb) });
    }
  },
  async listRecords({ kind, dealKey, owner, since, limit }) {
    const rows =
      (await rds<MailRecordDbRow[]>("mail_records_list", {
        kind,
        deal_key: dealKey || null,
        owner: owner || null,
        since: since || null,
        limit,
      })) || [];
    return rows.map(recordFromDb);
  },
  async liveDealKeys() {
    const connection_ids = (await rdsStore.listConnections()).map((c) => c.id);
    if (!connection_ids.length) return [];
    const out: string[] = [];
    for (let offset = 0; offset < 20_000; offset += 500) {
      const page = (await rds<{ id: string }[]>("list_deals", { connection_ids, limit: 500, offset })) || [];
      out.push(...page.map((r) => r.id));
      if (page.length < 500) break;
    }
    return out;
  },
};

/* ------------------------------------------------------------------ */
/* Neon backend                                                        */
/* ------------------------------------------------------------------ */

const NEON_SCHEMA = [
  // Same shape as the Aurora table (infra/trade-suite-rds-proxy migrate) so a
  // brand-new Neon database works end to end without running the PST migrate.
  `CREATE TABLE IF NOT EXISTS processed_deals (
    id TEXT PRIMARY KEY,
    po_numbers JSONB NOT NULL DEFAULT '[]',
    subject TEXT,
    primary_stage TEXT,
    slot TEXT,
    agent_id TEXT,
    execution_id TEXT,
    status TEXT,
    summary TEXT,
    confidence DOUBLE PRECISION,
    date_start TIMESTAMPTZ,
    date_end TIMESTAMPTZ,
    message_count INTEGER,
    doc_count INTEGER,
    parties_json JSONB NOT NULL DEFAULT '{}',
    result_json JSONB,
    error TEXT,
    processed_at TIMESTAMPTZ,
    cost_usd DOUBLE PRECISION,
    input_tokens INTEGER,
    output_tokens INTEGER,
    commercial_model TEXT,
    evidence_json JSONB,
    document_name TEXT,
    document_url TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS mail_connections (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    email TEXT NOT NULL,
    display_name TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    secret_enc TEXT NOT NULL,
    settings_json JSONB NOT NULL DEFAULT '{}',
    cursor_json JSONB NOT NULL DEFAULT '{}',
    last_sync_at TIMESTAMPTZ,
    last_error TEXT,
    sync_lock_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS mail_messages (
    connection_id TEXT NOT NULL,
    provider_message_id TEXT NOT NULL,
    internet_message_id TEXT,
    in_reply_to TEXT,
    references_json JSONB NOT NULL DEFAULT '[]',
    deal_key TEXT,
    subject TEXT,
    from_email TEXT,
    from_name TEXT,
    to_text TEXT,
    cc_text TEXT,
    sent_at TIMESTAMPTZ,
    body_text TEXT,
    attachments_json JSONB NOT NULL DEFAULT '[]',
    status TEXT NOT NULL,
    role TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (connection_id, provider_message_id)
  )`,
  `CREATE INDEX IF NOT EXISTS mail_messages_internet_id ON mail_messages (internet_message_id)`,
  `CREATE INDEX IF NOT EXISTS mail_messages_deal_key ON mail_messages (deal_key)`,
  `CREATE INDEX IF NOT EXISTS mail_messages_created ON mail_messages (created_at DESC)`,
  `ALTER TABLE mail_messages ADD COLUMN IF NOT EXISTS thread_key TEXT`,
  `ALTER TABLE mail_messages ADD COLUMN IF NOT EXISTS folder TEXT`,
  `CREATE INDEX IF NOT EXISTS mail_messages_conn_sent ON mail_messages (connection_id, sent_at DESC)`,
  `CREATE INDEX IF NOT EXISTS mail_messages_thread ON mail_messages (thread_key, sent_at DESC)`,
  `CREATE TABLE IF NOT EXISTS mail_deal_jobs (
    deal_key TEXT PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'pending',
    dirty BOOLEAN NOT NULL DEFAULT true,
    execution_id TEXT,
    agent_id TEXT,
    slot TEXT,
    pack_json JSONB,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    started_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS mail_deal_jobs_status ON mail_deal_jobs (status, dirty)`,
  `CREATE TABLE IF NOT EXISTS mail_reply_drafts (
    id TEXT PRIMARY KEY,
    thread_key TEXT,
    deal_key TEXT,
    connection_id TEXT,
    message_id TEXT,
    signer TEXT,
    drafted_by TEXT NOT NULL,
    prompt_version TEXT,
    draft_body TEXT NOT NULL,
    drafted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    sent_body TEXT,
    sent_at TIMESTAMPTZ,
    similarity REAL,
    edit_level TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS mail_reply_drafts_drafted ON mail_reply_drafts (drafted_at DESC)`,
  `CREATE TABLE IF NOT EXISTS mail_payments (
    id TEXT PRIMARY KEY, deal_key TEXT, connection_id TEXT, mailbox TEXT, subject TEXT, from_text TEXT,
    to_text TEXT, cc_text TEXT, mail_date TIMESTAMPTZ, attachment TEXT, status TEXT NOT NULL, execution_id TEXT,
    kind TEXT, side TEXT, payer TEXT, payee TEXT, amount NUMERIC, currency TEXT, value_date DATE, reference TEXT,
    allocations_json JSONB NOT NULL DEFAULT '[]', summary TEXT, confidence REAL, error TEXT, input_json JSONB,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS mail_payments_status ON mail_payments (status, updated_at)`,
  `CREATE TABLE IF NOT EXISTS mail_records (
    kind TEXT NOT NULL, id TEXT NOT NULL, deal_key TEXT, owner TEXT,
    data JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (kind, id)
  )`,
  `CREATE INDEX IF NOT EXISTS mail_records_deal ON mail_records (kind, deal_key, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS mail_records_owner ON mail_records (kind, owner, created_at DESC)`,
];

let schemaReady: Promise<void> | null = null;

async function q<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const sql = getSql();
  if (!schemaReady) {
    schemaReady = (async () => {
      for (const stmt of NEON_SCHEMA) await sql.query(stmt);
    })().catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  await schemaReady;
  const rows = await sql.query(text, params);
  return (Array.isArray(rows) ? rows : []) as T[];
}

const MESSAGE_COLS = `connection_id, provider_message_id, internet_message_id, in_reply_to,
  references_json, deal_key, subject, from_email, from_name, to_text, cc_text,
  sent_at, attachments_json, status, role, created_at`;

const INBOX_COLS = `connection_id, provider_message_id, internet_message_id, in_reply_to, thread_key, folder,
  deal_key, subject, from_email, from_name, to_text, cc_text, sent_at, attachments_json, status, role`;

const JOB_COLS = `deal_key, status, dirty, execution_id, agent_id, slot, pack_json,
  attempts, last_error, started_at, updated_at`;

const neonStore: MailStore = {
  listConnections: () =>
    q<MailConnectionRow>(
      `SELECT * FROM mail_connections ORDER BY created_at ASC`,
    ),
  async getConnection(id) {
    const rows = await q<MailConnectionRow>(
      `SELECT * FROM mail_connections WHERE id = $1`,
      [id],
    );
    return rows[0] ?? null;
  },
  async saveConnection(r) {
    await q(
      `INSERT INTO mail_connections (
        id, provider, email, display_name, status, secret_enc, settings_json,
        cursor_json, last_sync_at, last_error, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,now())
      ON CONFLICT (id) DO UPDATE SET
        provider = EXCLUDED.provider,
        email = EXCLUDED.email,
        display_name = EXCLUDED.display_name,
        status = EXCLUDED.status,
        secret_enc = EXCLUDED.secret_enc,
        settings_json = EXCLUDED.settings_json,
        cursor_json = EXCLUDED.cursor_json,
        last_sync_at = EXCLUDED.last_sync_at,
        last_error = EXCLUDED.last_error,
        updated_at = now()`,
      [
        r.id,
        r.provider,
        r.email,
        r.display_name,
        r.status,
        r.secret_enc,
        JSON.stringify(r.settings_json || {}),
        JSON.stringify(r.cursor_json || {}),
        r.last_sync_at,
        r.last_error,
      ],
    );
  },
  async deleteConnection(id) {
    await q(`DELETE FROM mail_messages WHERE connection_id = $1`, [id]);
    await q(`DELETE FROM mail_connections WHERE id = $1`, [id]);
  },
  async acquireLock(id, seconds) {
    const rows = await q(
      `UPDATE mail_connections
         SET sync_lock_until = now() + ($2 || ' seconds')::interval
       WHERE id = $1
         AND (sync_lock_until IS NULL OR sync_lock_until < now())
       RETURNING id`,
      [id, String(seconds)],
    );
    return rows.length > 0;
  },
  async releaseLock(id) {
    await q(`UPDATE mail_connections SET sync_lock_until = NULL WHERE id = $1`, [
      id,
    ]);
  },
  async knownMessageIds(connectionId, ids) {
    if (!ids.length) return [];
    const rows = await q<{ provider_message_id: string }>(
      `SELECT provider_message_id FROM mail_messages
       WHERE connection_id = $1 AND provider_message_id = ANY($2::text[])`,
      [connectionId, ids],
    );
    return rows.map((r) => r.provider_message_id);
  },
  async insertMessages(rows) {
    for (const m of rows) {
      await q(
        `INSERT INTO mail_messages (
          connection_id, provider_message_id, internet_message_id, in_reply_to,
          references_json, deal_key, subject, from_email, from_name, to_text,
          cc_text, sent_at, body_text, attachments_json, status, role, thread_key, folder
        ) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18)
        ON CONFLICT (connection_id, provider_message_id) DO NOTHING`,
        [
          m.connection_id,
          m.provider_message_id,
          m.internet_message_id,
          m.in_reply_to,
          JSON.stringify(m.references_json || []),
          m.deal_key,
          m.subject,
          m.from_email,
          m.from_name,
          m.to_text,
          m.cc_text,
          m.sent_at,
          m.body_text,
          JSON.stringify(m.attachments_json || []),
          m.status,
          m.role,
          m.thread_key ?? null,
          m.folder ?? null,
        ],
      );
    }
  },
  async dealKeysForMessageIds(ids) {
    if (!ids.length) return {};
    const rows = await q<{ internet_message_id: string; deal_key: string }>(
      `SELECT DISTINCT ON (internet_message_id) internet_message_id, deal_key
       FROM mail_messages
       WHERE internet_message_id = ANY($1::text[]) AND deal_key IS NOT NULL`,
      [ids],
    );
    return Object.fromEntries(rows.map((r) => [r.internet_message_id, r.deal_key]));
  },
  async messagesForDeal(dealKey, limit) {
    // Newest N, returned oldest → newest; duplicates across mailboxes collapse later.
    const rows = await q<StoredMailMessage>(
      `SELECT * FROM (
         SELECT ${MESSAGE_COLS}, body_text FROM mail_messages
         WHERE deal_key = $1 AND status = 'ingested'
         ORDER BY sent_at DESC NULLS LAST
         LIMIT $2
       ) t ORDER BY sent_at ASC NULLS FIRST`,
      [dealKey, limit],
    );
    return rows;
  },
  async recentMessages({ connectionId, limit }) {
    return q<MailMessageSummary>(
      `SELECT ${MESSAGE_COLS.split(",")
        .map((c) => `m.${c.trim()}`)
        .join(", ")},
              j.status AS job_status, j.last_error AS job_error
       FROM mail_messages m
       LEFT JOIN mail_deal_jobs j ON j.deal_key = m.deal_key
       WHERE ($1::text IS NULL OR m.connection_id = $1)
       ORDER BY m.sent_at DESC NULLS LAST
       LIMIT $2`,
      [connectionId ?? null, limit],
    );
  },
  async connectionStats() {
    const rows = await q<MailConnectionStats & { connection_id: string }>(
      `SELECT connection_id,
              count(*)::int AS messages,
              count(*) FILTER (WHERE status = 'ingested')::int AS ingested,
              count(*) FILTER (WHERE status = 'noise')::int AS noise,
              count(DISTINCT deal_key) FILTER (WHERE status = 'ingested')::int AS deals,
              max(sent_at) AS last_message_at
       FROM mail_messages GROUP BY connection_id`,
    );
    return Object.fromEntries(
      rows.map(({ connection_id, ...rest }) => [connection_id, rest]),
    );
  },
  async markJobsDirty(dealKeys) {
    if (!dealKeys.length) return;
    await q(
      `INSERT INTO mail_deal_jobs (deal_key, status, dirty, updated_at)
       SELECT k, 'pending', true, now() FROM unnest($1::text[]) AS k
       ON CONFLICT (deal_key) DO UPDATE SET dirty = true, updated_at = now()`,
      [dealKeys],
    );
  },
  async claimJobs(limit) {
    // Stale 'starting' rows (crashed run) become claimable again after 10 min.
    return q<MailDealJob>(
      `UPDATE mail_deal_jobs SET status = 'starting', dirty = false,
              started_at = now(), updated_at = now()
       WHERE deal_key IN (
         SELECT deal_key FROM mail_deal_jobs
         WHERE (dirty AND status NOT IN ('running', 'starting'))
            OR (status = 'starting' AND started_at < now() - interval '10 minutes')
         ORDER BY updated_at ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED
       )
       RETURNING ${JOB_COLS}`,
      [limit],
    );
  },
  runningJobs: (limit) =>
    q<MailDealJob>(
      `SELECT ${JOB_COLS} FROM mail_deal_jobs WHERE status = 'running'
       ORDER BY started_at ASC LIMIT $1`,
      [limit],
    ),
  async jobCounts() {
    const rows = await q<{ status: string; count: number }>(
      `SELECT status, count(*)::int AS count FROM mail_deal_jobs GROUP BY status`,
    );
    return Object.fromEntries(rows.map((r) => [r.status, r.count]));
  },
  async updateJob(dealKey, u) {
    const sets: string[] = [];
    const params: unknown[] = [dealKey];
    const push = (col: string, value: unknown, cast = "") => {
      params.push(value);
      sets.push(`${col} = $${params.length}${cast}`);
    };
    if (u.status !== undefined) push("status", u.status);
    if (u.dirty !== undefined) push("dirty", u.dirty);
    if (u.execution_id !== undefined) push("execution_id", u.execution_id);
    if (u.agent_id !== undefined) push("agent_id", u.agent_id);
    if (u.slot !== undefined) push("slot", u.slot);
    if (u.pack_json !== undefined)
      push("pack_json", u.pack_json == null ? null : JSON.stringify(u.pack_json), "::jsonb");
    if (u.attempts !== undefined) push("attempts", u.attempts);
    if (u.last_error !== undefined) push("last_error", u.last_error);
    if (u.started_at !== undefined) push("started_at", u.started_at);
    if (!sets.length) return;
    await q(
      `UPDATE mail_deal_jobs SET ${sets.join(", ")}, updated_at = now() WHERE deal_key = $1`,
      params,
    );
  },
  async getProcessedDeal(id) {
    const rows = await q<ProcessedDealRow>(
      `SELECT id, po_numbers, subject, primary_stage, slot, agent_id, status,
              summary, confidence, date_start, date_end, message_count, doc_count,
              parties_json, error, processed_at, cost_usd, result_json,
              commercial_model, evidence_json, document_name, document_url
       FROM processed_deals WHERE id = $1 LIMIT 1`,
      [id],
    );
    return rows[0] ?? null;
  },
  async upsertProcessedDeal(r) {
    await q(
      `INSERT INTO processed_deals (
        id, po_numbers, subject, primary_stage, slot, agent_id, execution_id,
        status, summary, confidence, date_start, date_end, message_count, doc_count,
        parties_json, result_json, error, processed_at, cost_usd, input_tokens,
        output_tokens, commercial_model, evidence_json, document_name, document_url
      ) VALUES (
        $1,$2::jsonb,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16::jsonb,
        $17,$18,$19,$20,$21,$22,$23::jsonb,$24,$25
      )
      ON CONFLICT (id) DO UPDATE SET
        po_numbers = EXCLUDED.po_numbers, subject = EXCLUDED.subject,
        primary_stage = EXCLUDED.primary_stage, slot = EXCLUDED.slot,
        agent_id = EXCLUDED.agent_id, execution_id = EXCLUDED.execution_id,
        status = EXCLUDED.status, summary = EXCLUDED.summary,
        confidence = EXCLUDED.confidence, date_start = EXCLUDED.date_start,
        date_end = EXCLUDED.date_end, message_count = EXCLUDED.message_count,
        doc_count = EXCLUDED.doc_count, parties_json = EXCLUDED.parties_json,
        result_json = EXCLUDED.result_json, error = EXCLUDED.error,
        processed_at = EXCLUDED.processed_at, cost_usd = EXCLUDED.cost_usd,
        input_tokens = EXCLUDED.input_tokens, output_tokens = EXCLUDED.output_tokens,
        commercial_model = EXCLUDED.commercial_model,
        evidence_json = EXCLUDED.evidence_json,
        document_name = EXCLUDED.document_name, document_url = EXCLUDED.document_url`,
      [
        r.id,
        JSON.stringify(r.po_numbers || []),
        r.subject,
        r.primary_stage,
        r.slot,
        r.agent_id,
        r.execution_id,
        r.status,
        r.summary,
        r.confidence,
        r.date_start,
        r.date_end,
        r.message_count,
        r.doc_count,
        JSON.stringify(r.parties_json || {}),
        r.result_json == null ? null : JSON.stringify(r.result_json),
        r.error,
        r.processed_at,
        r.cost_usd,
        r.input_tokens,
        r.output_tokens,
        r.commercial_model,
        r.evidence_json == null ? null : JSON.stringify(r.evidence_json),
        r.document_name,
        r.document_url,
      ],
    );
  },
  dealsByIds: (ids) =>
    ids.length
      ? q<ProcessedDealRow>(
          `SELECT id, po_numbers, subject, primary_stage, slot, agent_id, status,
                  summary, confidence, date_start, date_end, message_count, doc_count,
                  parties_json, error, processed_at, cost_usd, result_json,
                  commercial_model, document_name, document_url
           FROM processed_deals WHERE id = ANY($1::text[])`,
          [ids.slice(0, 200)],
        )
      : Promise.resolve([]),
  async inboxPage({ connectionIds, limit, q: search, before }) {
    if (!connectionIds.length) return { threads: [], messages: [], has_more: false };
    const like = search ? `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const threads = await q<{ thread_key: string; last_at: string; message_count: number }>(
      `WITH t AS (
         SELECT thread_key, max(sent_at) AS last_at,
                count(DISTINCT coalesce(internet_message_id, provider_message_id))::int AS message_count
         FROM mail_messages
         WHERE connection_id = ANY($1::text[]) AND status <> 'error'
           AND sent_at IS NOT NULL AND thread_key IS NOT NULL
           AND ($2::text IS NULL OR subject ILIKE $2 OR from_email ILIKE $2
                OR coalesce(from_name, '') ILIKE $2 OR coalesce(to_text, '') ILIKE $2
                OR coalesce(body_text, '') ILIKE $2)
         GROUP BY thread_key
         HAVING bool_or(coalesce(folder, 'inbox') <> 'sent')
       )
       SELECT thread_key, last_at, message_count FROM t
       WHERE $3::timestamptz IS NULL OR (last_at, thread_key) < ($3::timestamptz, $4::text)
       ORDER BY last_at DESC, thread_key DESC
       LIMIT $5`,
      [connectionIds, like, before?.at ?? null, before?.key ?? "", limit + 1],
    );
    const has_more = threads.length > limit;
    const page = threads.slice(0, limit);
    const keys = page.map((t) => t.thread_key);
    const messages = keys.length
      ? await q<InboxMessageRow>(
          `SELECT * FROM (
             SELECT d.*, row_number() OVER (PARTITION BY d.thread_key ORDER BY d.sent_at DESC) AS rn
             FROM (
               SELECT DISTINCT ON (thread_key, coalesce(internet_message_id, connection_id || ':' || provider_message_id))
                      ${INBOX_COLS}, left(coalesce(body_text, ''), 700) AS body_text
               FROM mail_messages
               WHERE connection_id = ANY($1::text[]) AND thread_key = ANY($2::text[])
                 AND status <> 'error' AND sent_at IS NOT NULL
               ORDER BY thread_key, coalesce(internet_message_id, connection_id || ':' || provider_message_id), sent_at DESC
             ) d
           ) r WHERE rn <= 8
           ORDER BY thread_key, sent_at ASC`,
          [connectionIds, keys],
        )
      : [];
    return { threads: page, messages, has_more };
  },
  async threadMessages({ connectionIds, threadKey, limit }) {
    const rows = await q<InboxMessageRow>(
      `SELECT * FROM (
         SELECT DISTINCT ON (coalesce(internet_message_id, connection_id || ':' || provider_message_id))
                ${INBOX_COLS}, body_text
         FROM mail_messages
         WHERE connection_id = ANY($1::text[]) AND thread_key = $2
           AND status <> 'error' AND sent_at IS NOT NULL
         ORDER BY coalesce(internet_message_id, connection_id || ':' || provider_message_id), sent_at DESC
       ) d
       ORDER BY sent_at DESC
       LIMIT $3`,
      [connectionIds, threadKey, limit],
    );
    return rows.reverse();
  },
  async logDraft(r) {
    await q(
      `INSERT INTO mail_reply_drafts
         (id, thread_key, deal_key, connection_id, message_id, signer, drafted_by, prompt_version, draft_body)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (id) DO NOTHING`,
      [r.id, r.thread_key, r.deal_key, r.connection_id, r.message_id, r.signer, r.drafted_by, r.prompt_version, r.draft_body],
    );
  },
  async getDraft(id) {
    const rows = await q<DraftLogRow>(`SELECT * FROM mail_reply_drafts WHERE id = $1`, [id]);
    return rows[0] ?? null;
  },
  async recordDraftSent(id, sent) {
    const rows = await q(
      `UPDATE mail_reply_drafts
       SET sent_body = $2, sent_at = now(), similarity = $3, edit_level = $4
       WHERE id = $1 AND sent_at IS NULL RETURNING id`,
      [id, sent.body, sent.similarity, sent.editLevel],
    );
    return rows.length > 0;
  },
  async upsertPayments(rows) {
    for (const r of rows) {
      const d = paymentToDb(r);
      const cols = Object.keys(d);
      const vals = cols.map((c) => (c.endsWith("_json") ? (d[c] == null ? null : JSON.stringify(d[c])) : d[c]));
      const marks = cols.map((c, i) => "$" + (i + 1) + (c.endsWith("_json") ? "::jsonb" : "")).join(", ");
      const sets = cols.slice(1).map((c) => c + " = EXCLUDED." + c).join(", ");
      await q("INSERT INTO mail_payments (" + cols.join(", ") + ") VALUES (" + marks + ") ON CONFLICT (id) DO UPDATE SET " + sets, vals);
    }
  },
  async listPayments({ status, ids, limit }) {
    const order = status === "pending" || status === "running" ? "updated_at ASC" : "mail_date DESC NULLS LAST";
    const rows = await q<PaymentDbRow>(
      "SELECT * FROM mail_payments WHERE ($1::text IS NULL OR status = $1) AND ($2::text[] IS NULL OR id = ANY($2::text[])) ORDER BY " +
        order +
        " LIMIT $3",
      [status || null, ids?.length ? ids : null, Math.max(1, Math.min(limit, 5000))],
    );
    return rows.map(paymentFromDb);
  },
  async upsertRecords(rows) {
    for (const r of rows) {
      const d = recordToDb(r);
      await q(
        `INSERT INTO mail_records (kind, id, deal_key, owner, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, COALESCE($6::timestamptz, now()), now())
         ON CONFLICT (kind, id) DO UPDATE SET
           deal_key = EXCLUDED.deal_key, owner = EXCLUDED.owner, data = EXCLUDED.data, updated_at = now()`,
        [d.kind, d.id, d.deal_key, d.owner, JSON.stringify(d.data), d.created_at],
      );
    }
  },
  async listRecords({ kind, dealKey, owner, since, limit }) {
    const rows = await q<MailRecordDbRow>(
      `SELECT kind, id, deal_key, owner, data, created_at, updated_at FROM mail_records
       WHERE kind = $1 AND ($2::text IS NULL OR deal_key = $2) AND ($3::text IS NULL OR owner = $3)
         AND ($4::timestamptz IS NULL OR created_at >= $4::timestamptz)
       ORDER BY created_at DESC LIMIT $5`,
      [kind, dealKey || null, owner || null, since || null, Math.max(1, Math.min(limit, 5000))],
    );
    return rows.map(recordFromDb);
  },
  liveDealKeys: async () =>
    (await q<{ deal_key: string }>(`SELECT DISTINCT deal_key FROM mail_messages WHERE deal_key IS NOT NULL`)).map(
      (r) => r.deal_key,
    ),
  listDrafts: ({ limit, since }) =>
    q<DraftLogRow>(
      `SELECT * FROM mail_reply_drafts
       WHERE ($2::timestamptz IS NULL OR drafted_at >= $2::timestamptz)
       ORDER BY drafted_at DESC LIMIT $1`,
      [Math.max(1, Math.min(limit, 5000)), since || null],
    ),
  recentDeals: (limit) =>
    q<ProcessedDealRow>(
      `SELECT id, po_numbers, subject, primary_stage, slot, agent_id, status,
              summary, confidence, date_start, date_end, message_count, doc_count,
              parties_json, error, processed_at, cost_usd, result_json,
              commercial_model, document_name, document_url
       FROM processed_deals ORDER BY date_end DESC NULLS LAST LIMIT $1`,
      [limit],
    ),
};

export function mailStoreConfigured(): boolean {
  return isRdsProxyEnabled() || Boolean(process.env.DATABASE_URL);
}

export function getMailStore(): MailStore {
  if (isRdsProxyEnabled()) return rdsStore;
  if (!process.env.DATABASE_URL) {
    throw new Error(
      "No database configured — set TRADE_SUITE_DB_MODE=rds-proxy or DATABASE_URL",
    );
  }
  return neonStore;
}
