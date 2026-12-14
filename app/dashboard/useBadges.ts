"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

// Tab counts (red badges) start from the server's numbers, then refresh on every page change
// and when a page announces a change (window event "bb:badges"), since the layout itself doesn't reload.
// The sidebar and the phone nav share one request per refresh.
let inflight: Promise<Record<string, number>> | null = null;
function fetchCounts() {
  if (!inflight) {
    inflight = fetch("/api/to-allocate/count", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { counts: {} }))
      .then((j) => (j?.counts ?? {}) as Record<string, number>)
      .catch(() => ({}))
      .finally(() => setTimeout(() => (inflight = null), 500));
  }
  return inflight;
}

/** Ask the nav to refresh its counts now (after allocating or holding a quote). */
export function refreshBadges() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("bb:badges"));
}

export function useBadges(initial: Record<string, number>) {
  const pathname = usePathname();
  const [badges, setBadges] = useState(initial);
  const keys = Object.keys(initial).join(",");
  useEffect(() => {
    if (!keys) return;
    let alive = true;
    const load = () =>
      fetchCounts().then((c) => {
        if (!alive) return;
        setBadges((prev) => {
          const next = { ...prev };
          for (const k of keys.split(",")) if (typeof c[k] === "number") next[k] = c[k];
          return next;
        });
      });
    load();
    window.addEventListener("bb:badges", load);
    return () => {
      alive = false;
      window.removeEventListener("bb:badges", load);
    };
  }, [pathname, keys]);
  return badges;
}
