"use client";

import { useMemo, useState } from "react";
import { WarningGroups } from "@/components/ops/warning-groups";
import {
  WARNING_WINDOWS,
  splitByWindow,
  warningToday,
  type EarlyWarning,
  type WarningWindow,
} from "@/lib/trade/earlyWarnings";
import { groupWarnings } from "@/lib/trade/groupWarnings";

const EMPTY: Record<WarningWindow, string> = {
  today: "Nothing due today.",
  week: "Nothing coming up in the next 7 days.",
  month: "Nothing else due this month.",
};

/**
 * Early warnings split by when they need action: Today (incl. overdue), Next 7 days, This month.
 * Each tab shows its own grouped issues; the count on each tab is warnings, not groups.
 */
export function WindowedWarnings({
  rows,
  limit,
  compact = false,
  initial = "today",
}: {
  rows: EarlyWarning[];
  limit?: number;
  compact?: boolean;
  initial?: WarningWindow;
}) {
  const [active, setActive] = useState<WarningWindow>(initial);
  const today = warningToday();
  const split = useMemo(() => splitByWindow(rows, today), [rows, today]);
  const groups = useMemo(() => groupWarnings(split[active]), [split, active]);
  const critical = split[active].filter((w) => w.severity === "critical").length;

  return (
    <div className={`ww ${compact ? "ww-compact" : ""}`}>
      <div className="ww-tabs" role="tablist" aria-label="When it needs action">
        {WARNING_WINDOWS.map((w) => {
          const n = split[w.id].length;
          const on = w.id === active;
          return (
            <button
              key={w.id}
              type="button"
              role="tab"
              aria-selected={on}
              title={w.hint}
              className={`ww-tab ${on ? "is-on" : ""}`}
              onClick={() => setActive(w.id)}
            >
              <span>{w.label}</span>
              <span className={`ww-count ${n ? "" : "is-zero"}`}>{n.toLocaleString()}</span>
            </button>
          );
        })}
      </div>
      {split[active].length ? (
        <p className="ww-summary">
          {split[active].length.toLocaleString()} warning{split[active].length === 1 ? "" : "s"}
          {critical ? `, ${critical.toLocaleString()} critical` : ""} in {groups.length} issue
          {groups.length === 1 ? "" : "s"}
          {limit && groups.length > limit ? ` · top ${limit} shown` : ""}
        </p>
      ) : (
        <p className="ww-empty">{EMPTY[active]}</p>
      )}
      <WarningGroups groups={groups} limit={limit} compact={compact} />
    </div>
  );
}
