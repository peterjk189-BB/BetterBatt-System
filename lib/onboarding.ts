import type { SupabaseClient } from "@supabase/supabase-js";

export type InviteFile = { kind: string; path: string; name: string };

export const FILE_KINDS = [
  "licence_front",
  "licence_back",
  "whitecard",
  "heights",
  "eec",
  "first_aid",
  "asbestos",
  "insurance",
  "workers_comp",
  "vehicle",
  "ticket",
] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export const FILE_KIND_LABEL: Record<string, string> = {
  licence_front: "Driver's licence (front)",
  licence_back: "Driver's licence (back)",
  whitecard: "White Card",
  heights: "Working at heights",
  eec: "EEC Certified Insulation Installer",
  first_aid: "First aid",
  asbestos: "Asbestos awareness",
  insurance: "Public liability certificate",
  workers_comp: "WorkCover / accident cover certificate",
  vehicle: "Vehicle rego / insurance",
  ticket: "Other ticket",
};

// attachments.category each kind is filed under when an invite is approved
export const FILE_KIND_CATEGORY: Record<string, string> = {
  licence_front: "Driver's Licence",
  licence_back: "Driver's Licence",
  whitecard: "White Card",
  heights: "Working at Heights",
  eec: "EEC Certificate",
  first_aid: "First Aid",
  asbestos: "Asbestos Awareness",
  insurance: "Insurance Certificate",
  workers_comp: "Workers Comp Certificate",
  vehicle: "Vehicle",
  ticket: "Other Ticket",
};

/** Minimum public liability cover a new subcontractor must hold (dollars). */
export const MIN_PL_COVER = 20_000_000;

export const BUSINESS_STRUCTURES = ["Sole trader", "Company", "Partnership", "Trust"] as const;

export const WORK_TYPES = [
  "Wall batts",
  "Ceiling batts",
  "Underfloor",
  "Acoustic batts",
  "Wall wrap",
  "DPC",
  "Retrofit / top-ups",
  "Commercial",
];

export const SERVICE_AREAS = [
  "Eastern suburbs",
  "South-East",
  "Northern",
  "Western",
  "Inner city",
  "Mornington Peninsula",
  "Geelong & Surf Coast",
  "Regional VIC",
];

export const EQUIPMENT = ["Ute or van", "Ladders & trestles", "Mobile scaffold", "Staple gun / tacker", "P2 masks & PPE", "Harness & anchors"];

/** Tickets collected with number / dates. `kind` is the upload slot for its photo. */
export const TICKETS = [
  { key: "heights", kind: "heights", label: "Working at heights", required: true, hint: "Statement of attainment, e.g. RIIWHS204E Work safely at heights.", expires: false },
  { key: "eec", kind: "eec", label: "EEC Certified Insulation Installer", required: false, hint: "Needed for ceiling jobs under Victorian Energy Upgrades (VEU).", expires: true },
  { key: "first_aid", kind: "first_aid", label: "First aid", required: false, hint: "Provide First Aid (HLTAID011).", expires: true },
  { key: "asbestos", kind: "asbestos", label: "Asbestos awareness", required: false, hint: "Useful for renovation and retrofit work.", expires: false },
] as const;

export type Ticket = { type: string; number: string; issued: string; expiry: string };
export type CrewMember = { name: string; phone: string; whitecard_number: string };
export type TradeReference = { company: string; contact: string; phone: string };

export const ACKNOWLEDGEMENTS = [
  { key: "swms", title: "Insulation SWMS", text: "I have read Better Batt's safe work method statement for installing batts, wall wrap and DPC (including working at heights, ceiling spaces and electrical hazards) and will follow it, and complete the SWMS on every job." },
  { key: "site_rules", title: "Site rules & code of conduct", text: "I and my crew will wear the right PPE, never work affected by drugs or alcohol, respect clients' homes and builders' sites, and photograph completed work when asked." },
  { key: "independent_contractor", title: "Independent contractor", text: "I run my own business and am responsible for my own tax, GST, superannuation and insurance, and for any workers I bring." },
  { key: "privacy", title: "Privacy consent", text: "Better Batt may store my details and documents securely and check them with the issuing bodies and my insurers, for engaging and paying me." },
] as const;

export type OnboardingData = {
  contact_name: string;
  date_of_birth?: string;
  emergency_contact?: string;
  company_name: string;
  trading_name: string;
  business_structure?: string;
  acn?: string;
  abn: string;
  gst_registered: boolean;
  invoicing_opt_in?: boolean;
  address: string;
  postcode: string;
  phone: string;
  email: string;
  whitecard_number: string;
  whitecard_state?: string;
  tickets?: Ticket[];
  insurance_insurer: string;
  insurance_policy: string;
  insurance_cover: string;
  insurance_expiry: string;
  employs_workers?: boolean;
  workers_comp_insurer?: string;
  workers_comp_policy?: string;
  workers_comp_expiry?: string;
  vehicle_rego?: string;
  work_types?: string[];
  service_areas?: string[];
  equipment?: string[];
  years_experience?: string;
  available_from?: string;
  crew?: CrewMember[];
  references?: TradeReference[];
  acknowledgements?: Record<string, string>;
  bank_account_name: string;
  bank_bsb: string;
  bank_account_number: string;
};

export type InviteState = "ok" | "missing" | "expired" | "cancelled" | "submitted";

/** Looks an invite up by its secret token (service-role client). */
export async function findInvite(admin: SupabaseClient, token: unknown) {
  if (typeof token !== "string" || !/^[0-9a-f-]{36}$/i.test(token)) {
    return { invite: null as any, state: "missing" as InviteState };
  }
  const { data: invite } = await admin.from("subcontractor_invites").select("*").eq("token", token).maybeSingle();
  if (!invite) return { invite: null as any, state: "missing" as InviteState };
  let state: InviteState = "ok";
  if (invite.status === "Cancelled" || invite.status === "Declined") state = "cancelled";
  else if (invite.status !== "Sent") state = "submitted";
  else if (new Date(invite.expires_at).getTime() < Date.now()) state = "expired";
  return { invite, state };
}

export function cleanAbn(s: string) {
  return s.replace(/\s+/g, "");
}
