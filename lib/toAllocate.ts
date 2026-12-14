// Operations > To allocate: accepted install quotes waiting for a work order.
// Worked out live, so the list can't drift from the quotes: a quote shows while it is Accepted and has no
// work order. Creating the work order takes it off. Supply only quotes are left out (they go out on a
// picking slip from the quote, not a work order). "On hold until" (migration 0127) parks it until a date,
// and "Not needed" hides it for good.

import { todayAU } from "@/lib/dates";

/** Only quotes accepted within this many days show, so old jobs from the Access days don't flood the list. */
export const LOOKBACK_DAYS = 180;
/** Waiting days that turn the chip amber / red. */
export const AMBER_DAYS = 7;
export const RED_DAYS = 14;

export const HOLD_REASONS = [
  "Waiting for frame stage",
  "Builder to confirm date",
  "Slab not poured yet",
  "Waiting on deposit",
  "Customer to confirm date",
  "Other",
] as const;

/** yyyy-mm-dd, n days from a yyyy-mm-dd date (negative goes back). */
export function addDaysISO(iso: string, n: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Whole days from a to b (both yyyy-mm-dd). */
export function daysBetweenISO(a: string, b: string) {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
}

/** The date a quote was accepted (Melbourne date), falling back to its entry date. */
export function acceptedDateOf(p: { accepted_at?: string | null; entry_date?: string | null }) {
  if (p.accepted_at) return new Date(p.accepted_at).toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" });
  return String(p.entry_date || "").slice(0, 10);
}

export function isHeld(p: { alloc_hold_until?: string | null }, today = todayAU()) {
  return !!p.alloc_hold_until && p.alloc_hold_until > today;
}

/**
 * Accepted install quotes (not supply only) with no work order yet, not marked Not needed, accepted within LOOKBACK_DAYS.
 * `select` is the projects columns to read; "*" keeps it working before migration 0127 is run.
 */
export async function loadUnallocated(supabase: any, select = "*") {
  const since = addDaysISO(todayAU(), -LOOKBACK_DAYS);
  const { data: projects, error } = await supabase
    .from("projects")
    .select(select)
    .eq("archived", false)
    .eq("outcome", "Accepted")
    .neq("job_type", "SUPPLY ONLY");
  if (error) return { projects: [] as any[], error: error.message as string };

  const recent = ((projects ?? []) as any[]).filter((p) => !p.alloc_dismissed_at && acceptedDateOf(p) >= since);
  const ids = recent.map((p) => p.id);
  if (!ids.length) return { projects: [] as any[], error: null };

  // A short id list goes in the request; a long one would overflow the URL, so read work orders whole instead.
  const woQuery = supabase.from("work_orders").select("project_id, archived");
  const { data: wos, error: woErr } = ids.length <= 120 ? await woQuery.in("project_id", ids) : await woQuery;
  if (woErr) return { projects: [] as any[], error: woErr.message as string };
  const hasWo = new Set(((wos ?? []) as any[]).filter((w) => !w.archived && w.project_id).map((w) => w.project_id));
  return { projects: recent.filter((p) => !hasWo.has(p.id)), error: null };
}

/** The red badge: unallocated quotes that aren't on hold. Never throws (the nav must always load). */
export async function countToAllocate(supabase: any) {
  try {
    const { projects } = await loadUnallocated(supabase);
    const today = todayAU();
    return projects.filter((p: any) => !isHeld(p, today)).length;
  } catch {
    return 0;
  }
}
