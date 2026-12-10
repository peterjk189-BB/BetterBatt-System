// Shared shape and option lists for the Site Visit checklist, used by the
// editor, the list, the print view and the "Create quote" prefill. The
// options mirror the paper/PDF Site Visit Checklist so the office sees the
// same boxes it always has.

export const VISIT_STATUSES = ["Booked", "Visited", "Quoted", "Cancelled"] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];

export const VISIT_TYPES = ["Retro fit", "Building site"] as const;

export const ROOF_TYPES = ["Tile roof", "Tin roof", "Pitched roof", "Flat roof"];
export const STOREYS = ["Single storey", "Double storey"];
export const TRUSS_SIZES = ["450", "600", "900", "Mixed"];
export const WALL_BATT_SIZES = ["430 (450 centres)", "580 (600 centres)", "Mixed"];
export const CEILING_METHODS = ["Contents", "Coverage"];
export const CEILING_EXISTING = ["Ceiling empty", "Blow-in installed", "Batts installed"];
export const ACCESS_LEVELS = ["Excellent", "Good", "Hard", "Limited", "Can't do"];
// Building-site (builder) visits
export const BUILD_STAGES = ["Frame stage", "Lock-up", "Pre-plaster", "Post-plaster"];
export const BATTEN_OPTIONS = ["Yes — battened", "No — plasterboard direct to trusses", "Not sure"];
export const SKYLIGHT_STATUS = ["Boxed out", "Not boxed out", "Part done", "To be confirmed with builder"];
export const SCAFFOLD_OPTIONS = ["Scaffold needed", "Scaffold supplied by builder", "Platform / trestles OK", "Ladder only"];
export const VOID_OPTIONS = ["Void protection required", "Void already protected by builder", "Not needed — no voids"];
export const isBuilderVisit = (t: string | null | undefined) => t === "Building site";

export const CEILING_SUITABILITY = ["Mixed"];
export const UNDERFLOOR_SUITABILITY = ["Mixed", "Cutting", "String batts"];
export const UNDERFLOOR_PRODUCTS = ["PolyFloor R2.5 450", "R2.0 450", "430 SoundBreak", "580 SoundBreak"];

export type Checklist = {
  roof: string[];
  storeys: string;
  truss: string;
  existing: string[];
  remove_batts: boolean;
  tile_lift: boolean;
  tile_lift_qty: string;
  /** Free-text notes for the job specifics section. */
  job_notes: string;
  quote_ceiling: boolean;
  /** Ceiling-only job: the Wall batts and Underfloor sections are hidden (and left off prints and quote prefill). */
  ceiling_only: boolean;
  quote_underfloor: boolean;

  ceiling_430_m2: string;
  ceiling_580_m2: string;
  ceiling_r_rating: string;
  ceiling_method: string;
  ceiling_suitability: string[];
  ceiling_access: string[];
  ceiling_notes: string;

  // Wall batts: ground floor and first floor external walls are kept separate because the stud
  // spacing (and so the batt size) can differ between levels.
  wall_ext_gf_m2: string;
  wall_ext_gf_size: string;
  wall_ext_ff_m2: string;
  wall_ext_ff_size: string;
  wall_int_m2: string;
  wall_r_rating: string;
  wall_int_r_rating: string;
  wall_suitability: string[];
  wall_access: string[];
  wall_notes: string;

  underfloor_415_m2: string;
  underfloor_565_m2: string;
  underfloor_suitability: string[];
  underfloor_access: string[];
  underfloor_products: string[];

  power_isolation_explained: boolean;

  // Retro-fit visits: someone other than the paying customer is at the house
  // (e.g. a tenant living there while the owner / agent pays the bill).
  site_contact_other: boolean;
  site_contact_name: string;
  site_contact_role: string;
  site_contact_phone: string;
  site_contact_email: string;
  site_contact_notes: string;

  // Building-site visits only
  quote_walls: boolean;
  stage: string;
  main_contact: string;
  lot_number: string;
  supervisor_name: string;
  supervisor_phone: string;
  supervisor_time: string;
  access_notes: string;
  batten: string;
  batten_spacing: string;
  batten_depth: string;
  ceiling_height: string;
  skylights: string;
  skylight_count: string;
  skylight_boxed_by: string;
  skylight_status: string;
  high_ceilings: string;
  high_access: string[];
  high_void: string[];
  highest_ceiling: string;
  area_over_3m: string;
  access_arranged_by: string;

  /** Room-by-room length × width, used to work out the m² on site. */
  rooms: Room[];
};

/** Who the site contact is, when they're not the customer paying the bill. */
export const SITE_CONTACT_ROLES = ["Tenant", "Owner", "Property manager / agent", "Family member", "Other"] as const;

export type Room = { id: string; area: "Ceiling" | "Underfloor"; name: string; length: string; width: string };

export function roomArea(r: Room) {
  return Math.round(num(r.length) * num(r.width) * 100) / 100;
}

export const EMPTY_CHECKLIST: Checklist = {
  roof: [],
  storeys: "",
  truss: "",
  existing: [],
  remove_batts: false,
  tile_lift: false,
  tile_lift_qty: "",
  job_notes: "",
  quote_ceiling: false,
  ceiling_only: false,
  quote_underfloor: false,

  ceiling_430_m2: "",
  ceiling_580_m2: "",
  ceiling_r_rating: "",
  ceiling_method: "",
  ceiling_suitability: [],
  ceiling_access: [],
  ceiling_notes: "",

  wall_ext_gf_m2: "",
  wall_ext_gf_size: "",
  wall_ext_ff_m2: "",
  wall_ext_ff_size: "",
  wall_int_m2: "",
  wall_r_rating: "",
  wall_int_r_rating: "",
  wall_suitability: [],
  wall_access: [],
  wall_notes: "",

  underfloor_415_m2: "",
  underfloor_565_m2: "",
  underfloor_suitability: [],
  underfloor_access: [],
  underfloor_products: [],

  power_isolation_explained: false,

  site_contact_other: false,
  site_contact_name: "",
  site_contact_role: "",
  site_contact_phone: "",
  site_contact_email: "",
  site_contact_notes: "",

  quote_walls: false,
  stage: "",
  main_contact: "",
  lot_number: "",
  supervisor_name: "",
  supervisor_phone: "",
  supervisor_time: "",
  access_notes: "",
  batten: "",
  batten_spacing: "",
  batten_depth: "",
  ceiling_height: "",
  skylights: "",
  skylight_count: "",
  skylight_boxed_by: "",
  skylight_status: "",
  high_ceilings: "",
  high_access: [],
  high_void: [],
  highest_ceiling: "",
  area_over_3m: "",
  access_arranged_by: "",

  rooms: [],
};

/** Fill any keys missing from a stored checklist (older rows, new options) with defaults. */
export function normaliseChecklist(raw: unknown): Checklist {
  const src = (raw && typeof raw === "object" ? raw : {}) as Partial<Checklist>;
  return { ...EMPTY_CHECKLIST, ...src };
}

export type SiteVisit = {
  id: string;
  visit_number: number;
  visit_date: string;
  visit_time: string | null;
  status: VisitStatus;
  visit_type: string;
  customer_id: string | null;
  customer_name: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  suburb: string | null;
  checklist: Checklist;
  notes: string | null;
  project_id: string | null;
  assigned_to: string | null;
  archived: boolean;
  created_at?: string;
  updated_at?: string;
};

export type Staff = { id: string; full_name: string | null };

export function staffLabel(s: { full_name: string | null } | null | undefined) {
  return s?.full_name || "Unnamed user";
}

export type VisitPhoto = {
  id: string;
  category: "Photo" | "Site plan" | "Other document";
  storage_path: string;
  file_name: string | null;
  caption: string | null;
  sort_order: number;
  created_at: string;
};

export function visitLabel(v: { visit_number: number; customer_name: string | null }) {
  return `SV${v.visit_number}${v.customer_name ? " — " + v.customer_name : ""}`;
}

export function num(s: string | null | undefined) {
  const n = parseFloat(String(s ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/** Short "what was measured" chips for the list and print header, e.g. "Underfloor 57 m²". */
export function measuredSummary(c: Checklist): string[] {
  const out: string[] = [];
  const ceiling = num(c.ceiling_430_m2) + num(c.ceiling_580_m2);
  const underfloor = num(c.underfloor_415_m2) + num(c.underfloor_565_m2);
  if (c.quote_ceiling || ceiling) out.push(ceiling ? `Ceiling ${ceiling} m²` : "Ceiling");
  if (c.ceiling_only) return out;
  const walls = num(c.wall_ext_gf_m2) + num(c.wall_ext_ff_m2) + num(c.wall_int_m2);
  if (c.quote_walls || walls) out.push(walls ? `Walls ${walls} m²` : "Walls");
  if (c.quote_underfloor || underfloor) out.push(underfloor ? `Underfloor ${underfloor} m²` : "Underfloor");
  return out;
}

export const STATUS_STYLES: Record<string, string> = {
  Booked: "bg-[#fff4d6] text-[#7a5a0f] border-[#f3d48a]",
  Visited: "bg-[#e8f0fe] text-[#1e4fbf] border-[#bcd0fb]",
  Quoted: "bg-[#e6f4ea] text-[#1f6b35] border-[#b7dfc2]",
  Cancelled: "bg-[#f1f0ed] text-[#6b6862] border-[#e4e1da]",
};
