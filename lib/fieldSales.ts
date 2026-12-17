// Sales Drive: shared types, option lists and the off-site time maths.
// Safe to import from client components.

export const PROSPECT_STAGES = ["Target", "Contacted", "Met", "Quoting", "Trial job", "Active account", "Dormant", "Lost"] as const;
export type ProspectStage = (typeof PROSPECT_STAGES)[number];

export const STAGE_STYLE: Record<string, string> = {
  Target: "bg-[#f1f0ed] text-[#4a4842] border-[#d3cfc4]",
  Contacted: "bg-[#fff4d6] text-[#7a5a0f] border-[#f3d48a]",
  Met: "bg-[#fde9c8] text-[#8a5a0b] border-[#f1c27a]",
  Quoting: "bg-[#e8f0fe] text-[#1e4fbf] border-[#bcd0fb]",
  "Trial job": "bg-[#dbe7ff] text-[#173f9c] border-[#9fbcf5]",
  "Active account": "bg-[#e6f4ea] text-[#1f6b35] border-[#b7dfc2]",
  Dormant: "bg-[#eceae4] text-[#6b6862] border-[#d3cfc4]",
  Lost: "bg-[#fde2e1] text-[#b3261e] border-[#f5b5b5]",
};

/** Map pin colour per stage. */
export const STAGE_COLOR: Record<string, string> = {
  Target: "#8b8f96",
  Contacted: "#e0911a",
  Met: "#e0911a",
  Quoting: "#2f6fd0",
  "Trial job": "#2f6fd0",
  "Active account": "#2f8f5b",
  Dormant: "#b0aca3",
  Lost: "#b3261e",
};

export const BUILDER_TYPES = [
  "Volume (100+ builds/yr)",
  "Medium (20–99 builds/yr)",
  "Small / custom (under 20)",
  "Townhouse / multi-unit developer",
  "Renovation / extension",
  "Commercial",
  "Referrer (architect, energy assessor, surveyor)",
] as const;

export const BUILD_AREAS = ["West", "North", "South-East", "East", "Inner", "Bayside", "Peninsula", "Geelong & Surf Coast", "Regional VIC"] as const;
export const TYPICAL_PRODUCTS = ["Single storey", "Double storey", "Mix of single and double", "Townhouses / units", "Custom homes", "Extensions"] as const;
export const BUYS = ["Supply and install", "Supply only", "Wall wrap", "DPC", "Acoustic", "Underfloor"] as const;
export const BUYING_METHODS = ["Quote per job", "Contract m² rates + builder POs", "Tender", "Not known yet"] as const;
export const LEAD_SOURCES = ["Spotted site sign", "Display home", "Cold call", "Referral", "Website enquiry", "Trade event", "Existing contact", "Other"] as const;
export const LOST_REASONS = ["Price", "Happy with current installer", "Builds too few", "No response", "Went broke / stopped building", "Other"] as const;

export const VISIT_TYPES = ["Office meeting", "Site drop-in", "Cold call / new estate", "Display home", "Samples drop", "Lunch or coffee", "Trade event", "Other"] as const;
export const VISIT_STATUSES = ["Planned", "Done", "Missed", "Cancelled"] as const;
export const OUTCOMES = ["Wants a quote", "Good interest", "Not now", "Wrong person", "Nobody there"] as const;
export const LEFT_ITEMS = ["Price list", "Samples", "Business card", "PL certificate", "Brochure"] as const;
export const MISSED_REASONS = ["Rescheduled by them", "Ran out of time", "Office work came up", "Sick / leave", "Other"] as const;
export const BUILD_STAGES = ["Slab", "Frame", "Lock-up", "Unknown"] as const;

export const DEFAULT_TARGET_PCT = 45;
export const DEFAULT_HOURS_PER_DAY = 7.6;
/** Rough cost per km for the reports (ATO cents-per-km rate). */
export const COST_PER_KM = 0.88;

export type Prospect = {
  id: string;
  name: string;
  customer_id: string | null;
  stage: ProspectStage;
  lost_reason: string | null;
  rating: "A" | "B" | "C" | null;
  builder_type: string | null;
  builds_per_year: number | null;
  build_areas: string[];
  typical_product: string | null;
  avg_value_per_build: number | null;
  current_supplier: string | null;
  why_switch: string | null;
  buys: string[];
  buying_method: string | null;
  lead_source: string | null;
  office_address: string | null;
  office_suburb: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  notes: string | null;
  owner_id: string | null;
  next_action: string | null;
  next_action_date: string | null;
  archived: boolean;
  created_at: string;
  updated_at: string;
};

export type Visit = {
  id: string;
  rep_id: string;
  visit_date: string;
  start_time: string | null;
  duration_min: number;
  travel_min: number;
  prospect_id: string | null;
  site_id: string | null;
  place_label: string | null;
  address: string | null;
  suburb: string | null;
  visit_type: string;
  meeting_with: string | null;
  purpose: string | null;
  status: (typeof VISIT_STATUSES)[number];
  missed_reason: string | null;
  checkin_at: string | null;
  checkin_lat: number | null;
  checkin_lng: number | null;
  checkout_at: string | null;
  checkout_lat: number | null;
  checkout_lng: number | null;
  outcome: string | null;
  outcome_notes: string | null;
  left_items: string[];
  stage_after: string | null;
  photo_paths: string[];
  km: number | null;
  created_at: string;
  sales_prospects?: { name: string; stage: string; builder_type: string | null } | null;
};

export type WeekPlan = {
  id: string;
  rep_id: string;
  week_start: string;
  status: "Draft" | "Submitted" | "Approved" | "Returned";
  work_days: number;
  hours_per_day: number;
  target_pct: number;
  submitted_at: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
};

export type StaffUser = { id: string; full_name: string | null };
export const staffName = (staff: StaffUser[], id: string | null | undefined) => (id ? staff.find((s) => s.id === id)?.full_name || "Unnamed user" : "Unassigned");

export const MIGRATION_NOTE = "0130_field_sales.sql";

/* ---------- dates (all yyyy-mm-dd strings, no time zones) ---------- */

const pad = (n: number) => String(n).padStart(2, "0");
export const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const dateOf = (iso: string) => new Date(iso.slice(0, 10) + "T00:00:00");
export function addDays(iso: string, n: number) {
  const d = dateOf(iso);
  d.setDate(d.getDate() + n);
  return isoOf(d);
}
/** Monday of the week the date falls in. */
export function mondayOf(iso: string) {
  const d = dateOf(iso);
  const dow = (d.getDay() + 6) % 7; // Mon = 0
  d.setDate(d.getDate() - dow);
  return isoOf(d);
}
export const weekDays = (monday: string) => [0, 1, 2, 3, 4].map((i) => addDays(monday, i));
export const dayLabel = (iso: string) => dateOf(iso).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });
export const dmy = (iso: string | null | undefined) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "—");
export const hhmm = (t: string | null | undefined) => (t ? t.slice(0, 5) : "");
export const fmtHours = (min: number) => `${(Math.round((min / 60) * 10) / 10).toLocaleString("en-AU")} h`;

/* ---------- off-site time ---------- */

/** Minutes spent at the stop: checked-in time if both check-in and check-out exist, else the planned time. */
export function onSiteMinutes(v: Pick<Visit, "checkin_at" | "checkout_at" | "duration_min">) {
  if (v.checkin_at && v.checkout_at) {
    const m = (new Date(v.checkout_at).getTime() - new Date(v.checkin_at).getTime()) / 60000;
    if (m > 0 && m < 12 * 60) return Math.round(m);
  }
  return v.duration_min || 0;
}

/** Off-site minutes a visit counts for. Done = actual; Planned = planned; Missed / Cancelled = 0. */
export function offSiteMinutes(v: Visit, mode: "actual" | "planned") {
  if (mode === "planned") return v.status === "Cancelled" ? 0 : (v.duration_min || 0) + (v.travel_min || 0);
  if (v.status !== "Done") return 0;
  return onSiteMinutes(v) + (v.travel_min || 0);
}

export function weekTargetMinutes(plan: Pick<WeekPlan, "work_days" | "hours_per_day" | "target_pct"> | null) {
  const days = plan?.work_days ?? 5;
  const hpd = plan?.hours_per_day ?? DEFAULT_HOURS_PER_DAY;
  const pct = plan?.target_pct ?? DEFAULT_TARGET_PCT;
  return { workMin: days * hpd * 60, targetMin: days * hpd * 60 * (pct / 100), pct };
}

export const pctOf = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/** Estimated yearly value of a builder: builds per year × average $ per build. */
export const estValue = (p: Pick<Prospect, "builds_per_year" | "avg_value_per_build">) =>
  p.builds_per_year && p.avg_value_per_build ? p.builds_per_year * Number(p.avg_value_per_build) : null;

export const money = (n: number) => "$" + Math.round(n).toLocaleString("en-AU");
export const kmoney = (n: number) => (n >= 1_000_000 ? `$${(n / 1_000_000).toFixed(2)}m` : n >= 10_000 ? `$${Math.round(n / 1000)}k` : money(n));

export function visitTitle(v: Visit) {
  return v.sales_prospects?.name || v.place_label || v.visit_type;
}
export function visitPlace(v: Pick<Visit, "address" | "suburb">) {
  return [v.address, v.suburb].filter(Boolean).join(", ");
}

/** The current position from the phone's GPS, or null if it's off or refused (check-in still works without it). */
export function currentPosition(): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  });
}

/* ---------- shared tailwind snippets ---------- */
export const ui = {
  card: "rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4",
  input: "w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm",
  label: "mb-1 block text-xs font-medium text-[var(--muted)]",
  btn: "rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-medium hover:border-accent disabled:opacity-50 whitespace-nowrap",
  btnPrimary: "rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50 whitespace-nowrap",
  pill: "inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold",
  th: "px-3 py-2 text-left text-xs font-semibold text-[var(--muted)]",
  td: "px-3 py-2 align-top",
};

export const VISIT_STATUS_STYLE: Record<string, string> = {
  Planned: "bg-[#e8f0fe] text-[#1e4fbf] border-[#bcd0fb]",
  Done: "bg-[#e6f4ea] text-[#1f6b35] border-[#b7dfc2]",
  Missed: "bg-[#fde2e1] text-[#b3261e] border-[#f5b5b5]",
  Cancelled: "bg-[#eceae4] text-[#6b6862] border-[#d3cfc4]",
};
