"use client";

import { useEffect, useState } from "react";
import type { CommissionEntry } from "./commissionParse";

/** The commission book's rows (GET /api/commissions), loaded once per page visit. */
let cache: Promise<CommissionEntry[]> | null = null;

function load(): Promise<CommissionEntry[]> {
  cache ||= fetch("/api/commissions")
    .then((r) => (r.ok ? r.json() : { entries: [] }))
    .then((b: { entries?: CommissionEntry[] }) => b.entries || [])
    .catch(() => {
      cache = null;
      return [];
    });
  return cache;
}

const EMPTY: CommissionEntry[] = [];

export function useCommissionBook(): CommissionEntry[] {
  const [rows, setRows] = useState<CommissionEntry[]>(EMPTY);
  useEffect(() => {
    let live = true;
    void load().then((r) => live && setRows(r));
    return () => {
      live = false;
    };
  }, []);
  return rows;
}
