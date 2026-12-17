"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { FACTORY, kmBetween, type GeoHit } from "@/lib/jobMap";
import { BUILDER_TYPES, PROSPECT_STAGES, STAGE_COLOR, addDays, dateOf, dayLabel, dmy, money, ui } from "@/lib/fieldSales";
import { StagePill } from "../Shared";

export type MapProspect = {
  id: string;
  name: string;
  stage: string;
  rating: string | null;
  builderType: string | null;
  buildsPerYear: number | null;
  value: number | null;
  lastVisit: string | null;
  address: string;
  suburb: string;
  key: string;
};
export type MapSite = { id: string; prospectId: string | null; name: string; stage: string; lat: number | null; lng: number | null; address: string; suburb: string; lots: string | null; buildStage: string | null; key: string };
export type MapOurJob = { id: string; label: string; customer: string; outcome: string; key: string };
export type MapVisit = { id: string; lat: number; lng: number; title: string; date: string };

type Stop = { kind: "prospect" | "site"; id: string; prospectId: string | null; name: string; address: string; suburb: string; lat: number; lng: number };

declare global {
  interface Window {
    L?: any;
  }
}
let leafletPromise: Promise<any> | null = null;
function loadLeaflet(): Promise<any> {
  if (window.L) return Promise.resolve(window.L);
  if (leafletPromise) return leafletPromise;
  leafletPromise = new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
    document.head.appendChild(css);
    const s = document.createElement("script");
    s.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
    s.async = true;
    s.onload = () => resolve(window.L);
    s.onerror = () => {
      leafletPromise = null;
      reject(new Error("Map library didn't load"));
    };
    document.head.appendChild(s);
  });
  return leafletPromise;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
function jitter(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  const a = ((h >>> 0) % 360) * (Math.PI / 180);
  return { dLat: Math.sin(a) * 0.0015, dLng: Math.cos(a) * 0.0019 };
}

/** Next 10 working days from today. */
function workdays(today: string) {
  const out: string[] = [];
  let d = today;
  while (out.length < 10) {
    const dow = dateOf(d).getDay();
    if (dow !== 0 && dow !== 6) out.push(d);
    d = addDays(d, 1);
  }
  return out;
}

export default function SalesMap({
  prospects,
  sites,
  ourJobs,
  visits,
  geocodes,
  repId,
  userId,
  today,
  focus,
}: {
  prospects: MapProspect[];
  sites: MapSite[];
  ourJobs: MapOurJob[];
  visits: MapVisit[];
  geocodes: GeoHit[];
  repId: string;
  userId: string;
  today: string;
  focus: string | null;
  prospectOptions: { id: string; name: string }[];
}) {
  const router = useRouter();
  const supabase = createClient();
  const [geo, setGeo] = useState(() => new Map(geocodes.map((g) => [g.key, g] as [string, GeoHit])));
  const [layers, setLayers] = useState({ prospects: true, sites: true, jobs: true, visits: true });
  const [stages, setStages] = useState<string[]>(PROSPECT_STAGES.filter((s) => s !== "Lost" && s !== "Dormant"));
  const [type, setType] = useState("");
  const [rating, setRating] = useState("");
  const [stale, setStale] = useState(false);
  const [sel, setSel] = useState<Stop | null>(null);
  const [day, setDay] = useState(workdays(today)[1] ?? today);
  const [stops, setStops] = useState<Stop[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [locating, setLocating] = useState("");
  const mapDiv = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const layerRef = useRef<any>(null);
  const routeRef = useRef<any>(null);

  // Look up any addresses not in the shared map cache yet (same cache as the Maps page).
  useEffect(() => {
    const keys = new Map<string, { address: string; suburb: string }>();
    for (const p of prospects) if (!geo.has(p.key)) keys.set(p.key, { address: p.address, suburb: p.suburb });
    for (const s of sites) if (s.lat == null && (s.address || s.suburb) && !geo.has(s.key)) keys.set(s.key, { address: s.address, suburb: s.suburb });
    for (const j of ourJobs) if (!geo.has(j.key)) keys.set(j.key, { address: "", suburb: "" }); // jobs: only those the Maps page has placed
    const todo = [...keys.entries()].filter(([, v]) => v.address || v.suburb);
    if (!todo.length) return;
    let cancelled = false;
    (async () => {
      for (let i = 0; i < todo.length; i += 20) {
        if (cancelled) return;
        setLocating(`Placing addresses on the map… ${i}/${todo.length}`);
        try {
          const res = await fetch("/api/maps/geocode", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items: todo.slice(i, i + 20).map(([, v]) => v) }) });
          const out = await res.json();
          if (!res.ok) throw new Error(out.error || "Lookup failed");
          setGeo((prev) => {
            const m = new Map(prev);
            for (const r of out.results as GeoHit[]) m.set(r.key, r);
            return m;
          });
          if (out.stoppedEarly) break;
        } catch (e: any) {
          setLocating(e?.message || "Lookup failed");
          return;
        }
      }
      if (!cancelled) setLocating("");
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pos = (key: string, id: string) => {
    const g = geo.get(key);
    if (!g || g.lat == null || g.lng == null) return null;
    const j = g.precision === "suburb" ? jitter(id) : { dLat: 0, dLng: 0 };
    return { lat: g.lat + j.dLat, lng: g.lng + j.dLng };
  };

  const cutoff = addDays(today, -60);
  const shownProspects = useMemo(
    () =>
      prospects.filter(
        (p) => stages.includes(p.stage) && (!type || p.builderType === type) && (!rating || p.rating === rating) && (!stale || !p.lastVisit || p.lastVisit < cutoff)
      ),
    [prospects, stages, type, rating, stale, cutoff]
  );
  const shownIds = new Set(shownProspects.map((p) => p.id));

  // Build / redraw the map.
  useEffect(() => {
    let alive = true;
    loadLeaflet()
      .then((L) => {
        if (!alive || !mapDiv.current) return;
        if (!mapRef.current) {
          mapRef.current = L.map(mapDiv.current, { zoomControl: true }).setView([FACTORY.lat, FACTORY.lng - 0.25], 10);
          L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(mapRef.current);
          L.marker([FACTORY.lat, FACTORY.lng], {
            icon: L.divIcon({ className: "", html: `<div style="background:#201f1c;color:#fff;font:600 11px sans-serif;padding:2px 6px;border-radius:4px;white-space:nowrap">Better Batt</div>`, iconSize: [70, 18], iconAnchor: [35, 9] }),
          }).addTo(mapRef.current);
        }
        if (layerRef.current) layerRef.current.remove();
        const g = L.layerGroup().addTo(mapRef.current);
        layerRef.current = g;
        const stopIds = new Set(stops.map((s) => s.id));
        if (layers.jobs)
          for (const j of ourJobs) {
            const p = pos(j.key, j.id);
            if (!p) continue;
            L.marker([p.lat, p.lng], { icon: L.divIcon({ className: "", html: `<div style="width:9px;height:9px;background:#201f1c;border:1.5px solid #fff;border-radius:2px"></div>`, iconSize: [10, 10], iconAnchor: [5, 5] }) })
              .bindTooltip(`${esc(j.label)} · ${esc(j.customer)} (${esc(j.outcome)})`)
              .addTo(g);
          }
        if (layers.visits)
          for (const v of visits) {
            L.circleMarker([v.lat, v.lng], { radius: 5, color: "#7c3aed", weight: 2, fillOpacity: 0.2 }).bindTooltip(`Visited ${dmy(v.date)} · ${esc(v.title)}`).addTo(g);
          }
        if (layers.sites)
          for (const s of sites) {
            if (s.prospectId && !shownIds.has(s.prospectId) && prospects.some((p) => p.id === s.prospectId)) continue;
            const p = s.lat != null && s.lng != null ? { lat: s.lat, lng: s.lng } : pos(s.key, s.id);
            if (!p) continue;
            const on = stopIds.has(s.id);
            L.marker([p.lat, p.lng], {
              icon: L.divIcon({ className: "", html: `<div style="width:11px;height:11px;background:#ea580c;border:${on ? "3px solid #7c3aed" : "1.5px solid #fff"};transform:rotate(45deg)"></div>`, iconSize: [12, 12], iconAnchor: [6, 6] }),
            })
              .bindTooltip(`Site · ${esc(s.name)}${s.lots ? ` · ${esc(s.lots)} lots` : ""}${s.buildStage ? ` · ${esc(s.buildStage)}` : ""}`)
              .on("click", () => setSel({ kind: "site", id: s.id, prospectId: s.prospectId, name: s.name, address: s.address, suburb: s.suburb, lat: p.lat, lng: p.lng }))
              .addTo(g);
          }
        if (layers.prospects)
          for (const pr of shownProspects) {
            const p = pos(pr.key, pr.id);
            if (!p) continue;
            const on = stopIds.has(pr.id);
            const c = STAGE_COLOR[pr.stage] ?? "#8b8f96";
            const r = pr.rating === "A" ? 9 : 7;
            L.circleMarker([p.lat, p.lng], { radius: r, color: on ? "#7c3aed" : "#fff", weight: on ? 4 : 2, fillColor: c, fillOpacity: 1 })
              .bindTooltip(`${esc(pr.name)} · ${esc(pr.stage)}${pr.rating ? ` · ${pr.rating}` : ""}`)
              .on("click", () => setSel({ kind: "prospect", id: pr.id, prospectId: pr.id, name: pr.name, address: pr.address, suburb: pr.suburb, lat: p.lat, lng: p.lng }))
              .addTo(g);
          }
        if (routeRef.current) routeRef.current.remove();
        if (stops.length) {
          routeRef.current = L.layerGroup().addTo(mapRef.current);
          L.polyline(
            stops.map((s) => [s.lat, s.lng]),
            { color: "#7c3aed", weight: 3, dashArray: "6 6" }
          ).addTo(routeRef.current);
          stops.forEach((s, i) =>
            L.marker([s.lat, s.lng], {
              icon: L.divIcon({ className: "", html: `<div style="width:22px;height:22px;border-radius:50%;background:#7c3aed;color:#fff;font:600 12px sans-serif;display:flex;align-items:center;justify-content:center;border:2px solid #fff">${i + 1}</div>`, iconSize: [22, 22], iconAnchor: [11, 11] }),
              zIndexOffset: 1000,
            }).addTo(routeRef.current)
          );
        }
        if (focus) {
          const f = prospects.find((p) => p.id === focus);
          const p = f && pos(f.key, f.id);
          if (p) mapRef.current.setView([p.lat, p.lng], 13);
        }
      })
      .catch(() => setMsg("The map couldn't load. Check the internet connection and reload."));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo, layers, shownProspects, stops]);

  const selProspect = sel?.prospectId ? prospects.find((p) => p.id === sel.prospectId) : null;
  const legs = stops.map((s, i) => kmBetween(i === 0 ? FACTORY : stops[i - 1], s) * 1.3);
  const totalKm = legs.reduce((a, b) => a + b, 0) + (stops.length ? kmBetween(stops[stops.length - 1], FACTORY) * 1.3 : 0);
  const travelMin = (km: number) => Math.max(5, Math.round(((km / 45) * 60) / 5) * 5);

  function bestOrder() {
    const left = [...stops];
    const out: Stop[] = [];
    let from: { lat: number; lng: number } = FACTORY;
    while (left.length) {
      left.sort((a, b) => kmBetween(from, a) - kmBetween(from, b));
      const n = left.shift()!;
      out.push(n);
      from = n;
    }
    setStops(out);
  }

  async function saveDay() {
    if (!stops.length) return;
    setBusy(true);
    setMsg("");
    let t = 8 * 60 + 30;
    const rows = stops.map((s, i) => {
      t += travelMin(legs[i]);
      const start = `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
      t += 60;
      return {
        rep_id: repId,
        visit_date: day,
        start_time: start,
        duration_min: 60,
        travel_min: travelMin(legs[i]),
        prospect_id: s.prospectId,
        site_id: s.kind === "site" ? s.id : null,
        place_label: s.prospectId ? null : s.name,
        address: s.address || null,
        suburb: s.suburb || null,
        visit_type: s.kind === "site" ? "Site drop-in" : "Office meeting",
        km: Math.round(legs[i] * 10) / 10,
        created_by: userId,
      };
    });
    const { error } = await supabase.from("sales_visits").insert(rows);
    setBusy(false);
    if (error) return setMsg(error.message);
    setStops([]);
    setMsg(`Saved ${rows.length} stops to ${dayLabel(day)}. Adjust times on the plan.`);
    router.refresh();
  }

  const gmaps = stops.length
    ? `https://www.google.com/maps/dir/${[`${FACTORY.lat},${FACTORY.lng}`, ...stops.map((s) => `${s.lat},${s.lng}`)].join("/")}`
    : null;

  const toggleStage = (s: string) => setStages((x) => (x.includes(s) ? x.filter((y) => y !== s) : [...x, s]));

  return (
    <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
      <aside className={ui.card + " flex flex-col gap-4 xl:w-60 xl:flex-none"}>
        <div>
          <div className="mb-1 text-xs font-semibold text-[var(--muted)]">LAYERS</div>
          {(
            [
              ["prospects", "Builders (office) by stage"],
              ["sites", "Builders' sites"],
              ["jobs", "Our jobs (accepted / complete)"],
              ["visits", "Visits, last 30 days"],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2 py-0.5 text-sm">
              <input type="checkbox" checked={layers[k]} onChange={(e) => setLayers({ ...layers, [k]: e.target.checked })} /> {label}
            </label>
          ))}
        </div>
        <div>
          <div className="mb-1 text-xs font-semibold text-[var(--muted)]">STAGE</div>
          {PROSPECT_STAGES.map((s) => (
            <label key={s} className="flex items-center gap-2 py-0.5 text-sm">
              <input type="checkbox" checked={stages.includes(s)} onChange={() => toggleStage(s)} />
              <span className="inline-block h-3 w-3 rounded-full" style={{ background: STAGE_COLOR[s] }} /> {s}
            </label>
          ))}
          <div className="mt-1 flex items-center gap-2 text-xs text-[var(--muted)]">
            <span className="inline-block h-2.5 w-2.5 rotate-45 bg-[#ea580c]" /> Site
            <span className="ml-2 inline-block h-2.5 w-2.5 rounded-sm bg-[#201f1c]" /> Our job
            <span className="ml-2 inline-block h-2.5 w-2.5 rounded-full border-2 border-[#7c3aed]" /> Visit
          </div>
        </div>
        <label>
          <span className={ui.label}>Builder type</span>
          <select className={ui.input} value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">All types</option>
            {BUILDER_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label>
          <span className={ui.label}>Rating</span>
          <select className={ui.input} value={rating} onChange={(e) => setRating(e.target.value)}>
            <option value="">Any</option>
            <option>A</option>
            <option>B</option>
            <option>C</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={stale} onChange={(e) => setStale(e.target.checked)} /> Not visited 60+ days
        </label>
        <p className="text-xs text-[var(--muted)]">Builders show at their office address; add sites on the builder record or with &ldquo;Spotted a site&rdquo;.</p>
      </aside>

      <div className="relative min-w-0 flex-1">
        <div ref={mapDiv} className="h-[70vh] min-h-[480px] w-full overflow-hidden rounded-xl border border-[var(--border)]" />
        {locating && <div className="absolute left-3 top-3 z-[500] rounded-lg bg-[var(--surface)] px-3 py-1.5 text-xs shadow">{locating}</div>}
      </div>

      <aside className="flex flex-col gap-4 xl:w-80 xl:flex-none">
        <section className={ui.card}>
          {sel ? (
            <>
              <div className="text-xs text-[var(--muted)]">{sel.kind === "site" ? "Building site" : "Builder"}</div>
              <div className="text-lg font-bold">{sel.name}</div>
              {selProspect && (
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <StagePill stage={selProspect.stage} />
                  {selProspect.rating && <span className={`${ui.pill} border-[var(--border)]`}>Rating {selProspect.rating}</span>}
                  {selProspect.buildsPerYear != null && <span className={`${ui.pill} border-[var(--border)]`}>{selProspect.buildsPerYear} builds/yr</span>}
                </div>
              )}
              <div className="mt-2 text-sm text-[var(--muted)]">
                {[sel.address, sel.suburb].filter(Boolean).join(", ") || "Pinned where it was spotted"}
                {selProspect && (
                  <>
                    <br />
                    Last visit {dmy(selProspect.lastVisit)}
                    {selProspect.value ? ` · est. ${money(selProspect.value)}/yr` : ""}
                  </>
                )}
                <br />
                {ourJobs.filter((j) => {
                  const p = pos(j.key, j.id);
                  return p && kmBetween(p, sel) < 5;
                }).length}{" "}
                of our jobs within 5 km
              </div>
              <div className="mt-3 flex gap-2">
                <button className={ui.btnPrimary + " flex-1"} disabled={stops.some((s) => s.id === sel.id)} onClick={() => setStops((x) => [...x, sel])}>
                  {stops.some((s) => s.id === sel.id) ? "In the day" : "Add to day"}
                </button>
                {sel.prospectId && (
                  <Link className={ui.btn} href={`/dashboard/field-sales/prospects/${sel.prospectId}?rep=${repId}`}>
                    Open
                  </Link>
                )}
              </div>
            </>
          ) : (
            <p className="text-sm text-[var(--muted)]">Click a pin to see the builder and add it to a day.</p>
          )}
        </section>
        <section className={ui.card}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-bold">Day plan</h2>
            <select className={ui.input + " w-auto"} value={day} onChange={(e) => setDay(e.target.value)} aria-label="Day">
              {workdays(today).map((d) => (
                <option key={d} value={d}>
                  {dayLabel(d)}
                </option>
              ))}
            </select>
          </div>
          <ol className="mt-2 divide-y divide-[var(--border)] text-sm">
            {stops.map((s, i) => (
              <li key={s.id} className="flex items-start gap-2 py-2">
                <span className="mt-0.5 flex h-5 w-5 flex-none items-center justify-center rounded-full bg-[#7c3aed] text-xs font-semibold text-white">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{s.name}</div>
                  <div className="text-xs text-[var(--muted)]">
                    {s.suburb || (s.kind === "site" ? "Site" : "")} · ~{Math.round(legs[i])} km, {travelMin(legs[i])} min drive
                  </div>
                </div>
                <button className="text-xs text-[var(--muted)] hover:text-[var(--bb-bad)]" onClick={() => setStops((x) => x.filter((y) => y.id !== s.id))} aria-label={`Remove ${s.name}`}>
                  ✕
                </button>
              </li>
            ))}
            {stops.length === 0 && <li className="py-2 text-[var(--muted)]">No stops yet.</li>}
          </ol>
          {stops.length > 0 && (
            <div className="mt-1 text-xs text-[var(--muted)]">
              ~{Math.round(totalKm)} km round trip from Bayswater · {Math.round((stops.length * 60 + legs.reduce((a, k) => a + travelMin(k), 0)) / 6) / 10} h off site
            </div>
          )}
          <div className="mt-3 flex flex-col gap-2">
            <button className={ui.btn} disabled={stops.length < 2} onClick={bestOrder}>
              Best route order
            </button>
            <button className={ui.btnPrimary} disabled={busy || !stops.length} onClick={saveDay}>
              Save to week plan
            </button>
            {gmaps && (
              <a className={ui.btn + " text-center"} href={gmaps} target="_blank" rel="noreferrer">
                Open in Google Maps
              </a>
            )}
          </div>
          {msg && <p className="mt-2 text-sm">{msg}</p>}
        </section>
      </aside>
    </div>
  );
}
