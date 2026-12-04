// Shared bits for the Maps page (app/dashboard/maps). Safe to import from client components.

export type MapStatus = "quoted" | "pending" | "complete" | "lost";

export type MapJob = {
  id: string; // project id
  label: string; // Q1125 / Q1125-A
  woLabel: string | null; // QW1125 when a work order exists
  woId: string | null;
  customer: string;
  category: string; // Builder / Retro Fit / Private
  jobType: string;
  site: string;
  address: string;
  suburb: string;
  status: MapStatus;
  value: number; // ex GST
  m2: number; // stock products only
  date: string; // yyyy-mm-dd: quoted / accepted / completed date, by status
  entryDate: string;
  contractor: string | null;
  key: string; // geocode cache key
};

export type GeoHit = { key: string; lat: number | null; lng: number | null; precision: "address" | "suburb" | "none" };

export const STATUS_INFO: Record<MapStatus, { label: string; color: string; dateLabel: string }> = {
  quoted: { label: "Quoted", color: "#2f6fd0", dateLabel: "Quoted" },
  pending: { label: "Pending", color: "#e0911a", dateLabel: "Accepted" },
  complete: { label: "Complete", color: "#2f8f5b", dateLabel: "Completed" },
  lost: { label: "Lost", color: "#8b8f96", dateLabel: "Quoted" },
};

export const FACTORY = { label: "Better Batt factory", address: "23 Newcastle Road", suburb: "Bayswater", lat: -37.8435, lng: 145.2675 };

/** Drops a leading "Lot 12," so the geocoder looks up the street address. */
export function streetOnly(address: string | null | undefined) {
  // "Lot 2, 55 Sutherland St" -> "55 Sutherland St"; "Lots 4531-4538 Alambadi Cct" -> "Alambadi Cct"
  return (address || "").replace(/^\s*lots?\s+[\w/-]+\s*,?\s*/i, "").trim();
}

/** Normalised cache key for a site's address + suburb. */
export function geoKey(address: string | null | undefined, suburb: string | null | undefined) {
  const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  return `${n(streetOnly(address))}|${n(suburb || "")}`;
}

/** Great-circle distance in km. */
export function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = Math.PI / 180;
  const dl = (b.lat - a.lat) * r;
  const dg = (b.lng - a.lng) * r;
  const h = Math.sin(dl / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dg / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** Rough region of Melbourne/Victoria a job falls in, for the report. */
export function regionOf(lat: number, lng: number) {
  if (lng < 144.5) return "Geelong & Surf Coast";
  if (lat < -38.15 && lng < 145.25) return "Peninsula";
  if (lng < 144.9) return lat > -37.75 ? "North" : "West";
  if (lat > -37.72 && lng < 145.05) return "North";
  if (lat < -37.9 && lng < 145.08) return "Bayside";
  if (lat < -37.95 || (lat < -37.9 && lng > 145.25)) return "South-East";
  if (lng < 145.05) return "Inner";
  return "East";
}
