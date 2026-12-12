"use client";

import { useSyncExternalStore } from "react";
import type { StepRecord, StepRecords, StepStatus } from "./orderSteps";

/** Stages confirmed by hand (GET /api/order-steps), shared by every order on the page. */
let records: StepRecords = {};
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function load() {
  loading ||= fetch("/api/order-steps", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : { records: {} }))
    .then((b: { records?: StepRecords }) => {
      records = b.records || {};
      emit();
    })
    .catch(() => {
      loading = null;
    });
}

function subscribe(l: () => void) {
  listeners.add(l);
  load();
  return () => listeners.delete(l);
}

const EMPTY: StepRecords = {};

export function useOrderSteps(): StepRecords {
  return useSyncExternalStore(subscribe, () => records, () => EMPTY);
}

/** Confirm a stage (or take the confirmation back with status null). Throws with a readable message. */
export async function saveOrderStep(input: {
  deal: string;
  stage: string;
  status: StepStatus | null;
  date?: string;
  by: string;
  note?: string;
}): Promise<void> {
  const body = input.status ? { ...input } : { deal: input.deal, stage: input.stage, by: input.by, clear: true };
  const res = await fetch("/api/order-steps", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = (await res.json().catch(() => ({}))) as { error?: string; deal?: string; record?: StepRecord | null };
  if (!res.ok) throw new Error(j.error || `Could not save (${res.status})`);
  const key = j.deal || input.deal;
  const forDeal = { ...(records[key] || {}) };
  if (j.record) forDeal[input.stage] = j.record;
  else delete forDeal[input.stage];
  records = { ...records, [key]: forDeal };
  emit();
}

/** [date, sender, To] for the team's mail on one order (GET /api/order-steps?mail=1&deal=…). */
export type TeamMailRow = [string, string, string[]];
const mailByDeal = new Map<string, TeamMailRow[]>();
const mailLoads = new Map<string, Promise<void>>();
const mailListeners = new Set<() => void>();
let mailVersion = 0;

function loadMail(key: string) {
  if (mailLoads.has(key)) return;
  mailLoads.set(
    key,
    fetch(`/api/order-steps?mail=1&deal=${encodeURIComponent(key)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { mail: {} }))
      .then((b: { mail?: Record<string, TeamMailRow[]> }) => {
        mailByDeal.set(key, b.mail?.[key] || []);
        mailVersion++;
        mailListeners.forEach((x) => x());
      })
      .catch(() => {
        mailLoads.delete(key);
      }),
  );
}

const NO_MAIL: TeamMailRow[] = [];

export function useTeamMail(key: string): TeamMailRow[] {
  useSyncExternalStore(
    (l) => {
      mailListeners.add(l);
      loadMail(key);
      return () => mailListeners.delete(l);
    },
    () => mailVersion,
    () => 0,
  );
  return mailByDeal.get(key) || NO_MAIL;
}
