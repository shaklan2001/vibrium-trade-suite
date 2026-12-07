"use client";

import { useEffect, useState } from "react";
import type { PersonStats } from "@/lib/trade/people/people";

export type PeopleMap = {
  people: PersonStats[];
  /** personId → deal keys (mailboxSourceId or id) they own / are on. */
  map: Record<string, { owner: string[]; involved: string[] }>;
  historyBuiltAt: string | null;
};

let cache: Promise<PeopleMap> | null = null;

function load(): Promise<PeopleMap> {
  cache ||= fetch("/api/people?map=1", { cache: "no-store" })
    .then(async (r) => {
      if (!r.ok) throw new Error(`Team list failed (${r.status})`);
      const j = (await r.json()) as Partial<PeopleMap>;
      return { people: j.people || [], map: j.map || {}, historyBuiltAt: j.historyBuiltAt ?? null };
    })
    .catch((err) => {
      cache = null;
      throw err;
    });
  return cache;
}

/** Team people and which deals each one owns / is on (from the Team & deals index). */
export function usePeopleMap() {
  const [data, setData] = useState<PeopleMap | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    load()
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e instanceof Error ? e.message : "Could not load the team"));
    return () => {
      live = false;
    };
  }, []);
  return { data, error, loading: !data && !error };
}

/** deal key → owner person id. */
export function ownerByDeal(p: PeopleMap | null) {
  const out = new Map<string, string>();
  if (!p) return out;
  for (const [id, m] of Object.entries(p.map)) for (const k of m.owner) out.set(k, id);
  return out;
}
