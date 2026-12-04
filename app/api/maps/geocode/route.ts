import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/invoiceServer";
import { geoKey, streetOnly, type GeoHit } from "@/lib/jobMap";

export const runtime = "nodejs";
export const maxDuration = 60;

// Finds map positions for job site addresses (Maps page, office and admin only).
// Uses OpenStreetMap's free Nominatim geocoder, which allows at most one lookup a
// second, so lookups run one at a time with a pause, and every answer is cached
// in job_geocodes so an address is only ever looked up once.

const UA = "BetterBattSystem/1.0 (enquiries@betterbattinsulation.com.au)";
const BUDGET_MS = 50_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let lastCall = 0;
async function nominatim(q: string): Promise<{ lat: number; lng: number } | null> {
  const wait = lastCall + 1100 - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall = Date.now();
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=au&q=${encodeURIComponent(q)}`;
  const res = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "en-AU" }, cache: "no-store" });
  if (!res.ok) throw new Error(`Geocoder ${res.status}`);
  const rows = (await res.json()) as { lat: string; lon: string }[];
  if (!rows?.length) return null;
  return { lat: Number(rows[0].lat), lng: Number(rows[0].lon) };
}

export async function POST(req: Request) {
  const ctx = await requireStaff();
  if (!ctx) return NextResponse.json({ error: "Not authorized" }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const items: { address?: string; suburb?: string }[] = Array.isArray(body.items) ? body.items.slice(0, 40) : [];

  // Skip anything already cached (another user may have just looked it up).
  const wanted = new Map<string, { address: string; suburb: string }>();
  for (const it of items) {
    const address = String(it.address || "").trim();
    const suburb = String(it.suburb || "").trim();
    if (!address && !suburb) continue;
    wanted.set(geoKey(address, suburb), { address, suburb });
  }
  const keys = [...wanted.keys()];
  const { data: cached, error } = keys.length
    ? await ctx.supabase.from("job_geocodes").select("key, lat, lng, precision").in("key", keys)
    : { data: [], error: null };
  if (error) return NextResponse.json({ error: "Run migration 0117_job_map_geocodes.sql in Supabase first." }, { status: 500 });

  const results: GeoHit[] = (cached ?? []) as GeoHit[];
  const done = new Set(results.map((r) => r.key));
  const t0 = Date.now();
  let stoppedEarly = false;

  for (const [key, { address, suburb }] of wanted) {
    if (done.has(key)) continue;
    if (Date.now() - t0 > BUDGET_MS) {
      stoppedEarly = true;
      break;
    }
    const street = streetOnly(address);
    let hit: { lat: number; lng: number } | null = null;
    let precision: GeoHit["precision"] = "none";
    let query = "";
    try {
      if (street) {
        query = [street, suburb, "VIC"].filter(Boolean).join(", ");
        hit = await nominatim(query);
        if (hit) precision = "address";
      }
      if (!hit && suburb) {
        query = `${suburb}, VIC`;
        hit = await nominatim(query);
        if (hit) precision = "suburb";
      }
    } catch {
      stoppedEarly = true; // geocoder busy or down: try again on the next visit, cache nothing
      break;
    }
    const row = { key, query: query || key, lat: hit?.lat ?? null, lng: hit?.lng ?? null, precision };
    await ctx.supabase.from("job_geocodes").upsert(row, { onConflict: "key" });
    results.push({ key, lat: row.lat, lng: row.lng, precision });
    done.add(key);
  }

  return NextResponse.json({ results, stoppedEarly });
}
