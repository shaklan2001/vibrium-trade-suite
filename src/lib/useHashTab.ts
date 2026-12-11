"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * The open tab of a page, kept in the URL hash (#checks) so a link or a reload lands on it.
 * The first tab leaves the hash empty.
 */
export function useHashTab<T extends string>(tabs: readonly T[]): [T, (t: T) => void] {
  const first = tabs[0];
  const [tab, setTabState] = useState<T>(first);
  useEffect(() => {
    const read = () => {
      const h = window.location.hash.slice(1);
      setTabState((tabs as readonly string[]).includes(h) ? (h as T) : first);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
    // `tabs` is a module constant on every page that uses this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first]);
  const setTab = useCallback(
    (t: T) => {
      setTabState(t);
      window.history.replaceState(null, "", t === first ? window.location.pathname + window.location.search : `#${t}`);
    },
    [first],
  );
  return [tab, setTab];
}
