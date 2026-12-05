"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { FACTORY, STATUS_INFO, kmBetween, regionOf, type GeoHit, type MapJob, type MapStatus } from "@/lib/jobMap";

// Leaflet (open-source map library) is loaded from a CDN when the page opens, so the
// app needs no new package. Map tiles are OpenStreetMap's.
const LEAFLET_VER = "1.9.4";
declare global {
  interface Window {
    L?: any;
  }
}
let leafletPromise: Promise<any> | null = null;
function loadLeaflet(): Promise<any> {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  if (window.L) return Promise.resolve(window.L);
  if (leafletPromise) return leafletPromise;
  leafletPromise = new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = `https://unpkg.com/leaflet@${LEAFLET_VER}/dist/leaflet.css`;
    document.head.appendChild(css);
    const s = document.createElement("script");
    s.src = `https://unpkg.com/leaflet@${LEAFLET_VER}/dist/leaflet.js`;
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

type Pt = MapJob & { lat: number; lng: number; approx: boolean; km: number; region: string };

const ORDER: MapStatus[] = ["quoted", "pending", "complete", "lost"];
const PERIODS = [
  { v: "3", label: "Last 3 months" },
  { v: "6", label: "Last 6 months" },
  { v: "12", label: "Last 12 months" },
  { v: "fy", label: "This financial year" },
  { v: "all", label: "All (2 years)" },
];
const REGIONS = ["East", "Inner", "South-East", "Bayside", "Peninsula", "North", "West", "Geelong & Surf Coast"];

const money = (n: number) => "$" + Math.round(n).toLocaleString("en-AU");
const kmoney = (n: number) => (n >= 1_000_000 ? `$${(n / 1_000_000).toFixed(2)}m` : n >= 10_000 ? `$${Math.round(n / 1000)}k` : money(n));
const fmtDate = (iso: string) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "—");
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Pin drawn as SVG: complete = green tick, pending = amber diamond, quoted = blue ring, lost = grey cross. */
function pinSvg(st: MapStatus, selected: boolean, approx: boolean) {
  const c = STATUS_INFO[st].color;
  let g = "";
  if (selected) g += `<circle cx="16" cy="16" r="15" fill="${c}" opacity=".25"/><circle cx="16" cy="16" r="15" fill="none" stroke="${c}" stroke-width="2"/>`;
  if (st === "complete") g += `<circle cx="16" cy="16" r="8.5" fill="${c}" stroke="#fff" stroke-width="2"/><path d="M12.4 16.2l2.4 2.4 4.6-4.8" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"/>`;
  else if (st === "pending") g += `<rect x="9" y="9" width="14" height="14" rx="2" transform="rotate(45 16 16)" fill="${c}" stroke="#fff" stroke-width="2"/>`;
  else if (st === "quoted") g += `<circle cx="16" cy="16" r="7.5" fill="#fff" stroke="${c}" stroke-width="4"/>`;
  else g += `<circle cx="16" cy="16" r="6.5" fill="${c}" stroke="#fff" stroke-width="1.5"/><path d="M13.5 13.5l5 5M18.5 13.5l-5 5" stroke="#fff" stroke-width="1.6"/>`;
  if (approx) g += `<circle cx="16" cy="16" r="12" fill="none" stroke="${c}" stroke-width="1.2" stroke-dasharray="2 2"/>`;
  return `<svg width="32" height="32" viewBox="0 0 32 32" style="filter:drop-shadow(0 1px 1.5px rgba(0,0,0,.35))">${g}</svg>`;
}

/** Small stable offset (~150 m) so several jobs placed at the same suburb centre don't sit exactly on top of each other. */
function jitter(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  const a = ((h >>> 0) % 360) * (Math.PI / 180);
  const r = 0.0008 + (((h >>> 8) % 100) / 100) * 0.0012;
  return { dLat: Math.sin(a) * r, dLng: Math.cos(a) * r * 1.27 };
}

function inPeriod(iso: string, period: string) {
  if (period === "all") return true;
  const d = new Date(iso.slice(0, 10) + "T00:00:00");
  const now = new Date();
  if (period === "fy") {
    const fyStart = new Date(now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1, 6, 1);
    return d >= fyStart;
  }
  const from = new Date(now.getFullYear(), now.getMonth() - Number(period), now.getDate());
  return d >= from;
}

export default function JobMap({
  jobs,
  noAddress,
  geocodes,
  geoMissingTable,
  monthsBack,
  errors,
}: {
  jobs: MapJob[];
  noAddress: number;
  geocodes: GeoHit[];
  geoMissingTable: boolean;
  monthsBack: number;
  errors: string[];
}) {
  const [geo, setGeo] = useState<Map<string, GeoHit>>(() => new Map(geocodes.map((g) => [g.key, g] as [string, GeoHit])));
  const [on, setOn] = useState<Record<MapStatus, boolean>>({ quoted: true, pending: true, complete: true, lost: false });
  const [period, setPeriod] = useState("12");
  const [category, setCategory] = useState("all");
  const [q, setQ] = useState("");
  const [scope, setScope] = useState<"all" | "view">("all");
  const [sort, setSort] = useState<"date" | "value" | "km">("date");
  const [rings, setRings] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [bounds, setBounds] = useState<{ s: number; w: number; n: number; e: number } | null>(null);
  const [mapErr, setMapErr] = useState("");
  const [locating, setLocating] = useState<{ done: number; total: number; note?: string } | null>(null);
  const [fullScreen, setFullScreen] = useState(false);
  const [showPanel, setShowPanel] = useState(true);
  useEffect(() => {
    try {
      if (localStorage.getItem("bb.maps.fullPanel") === "0") setShowPanel(false);
    } catch {}
  }, []);
  function togglePanel() {
    setShowPanel((v) => {
      try {
        localStorage.setItem("bb.maps.fullPanel", v ? "0" : "1");
      } catch {}
      return !v;
    });
  }
  useEffect(() => {
    if (!fullScreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullScreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullScreen]);

  const mapDiv = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const pinLayer = useRef<any>(null);
  const ringLayer = useRef<any>(null);
  const fittedOnce = useRef(false);

  // ---- look up any addresses that haven't been placed yet ----
  useEffect(() => {
    if (geoMissingTable) return;
    const seen = new Set<string>();
    const todo: { address: string; suburb: string; key: string }[] = [];
    for (const j of [...jobs].sort((a, b) => b.date.localeCompare(a.date))) {
      if (geo.has(j.key) || seen.has(j.key)) continue;
      seen.add(j.key);
      todo.push({ address: j.address, suburb: j.suburb, key: j.key });
    }
    if (!todo.length) return; // newest jobs go first, so the ones people care about appear soonest
    let cancelled = false;
    (async () => {
      setLocating({ done: 0, total: todo.length });
      let done = 0;
      for (let i = 0; i < todo.length && !cancelled; i += 25) {
        const batch = todo.slice(i, i + 25);
        try {
          const res = await fetch("/api/maps/geocode", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ items: batch.map(({ address, suburb }) => ({ address, suburb })) }),
          });
          const out = await res.json();
          if (!res.ok) throw new Error(out.error || "Lookup failed");
          if (cancelled) return;
          setGeo((prev) => {
            const m = new Map(prev);
            for (const r of out.results as GeoHit[]) m.set(r.key, r);
            return m;
          });
          done += (out.results as GeoHit[]).filter((r) => batch.some((b) => b.key === r.key)).length;
          setLocating({ done, total: todo.length });
          if (out.stoppedEarly && done < i + batch.length) {
            setLocating({ done, total: todo.length, note: "The address lookup service is busy. The rest will be placed next time the page opens." });
            return;
          }
        } catch (e: any) {
          setLocating({ done, total: todo.length, note: e?.message || "Lookup failed" });
          return;
        }
      }
      if (!cancelled) setLocating(null);
    })();
    return () => {
      cancelled = true;
    };
    // Runs once per page load: the addresses come from the server.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- placed jobs + filters ----
  const placed: Pt[] = useMemo(() => {
    const out: Pt[] = [];
    for (const j of jobs) {
      const g = geo.get(j.key);
      if (!g || g.lat == null || g.lng == null) continue;
      const approx = g.precision === "suburb";
      const jt = approx ? jitter(j.id) : { dLat: 0, dLng: 0 };
      const lat = g.lat + jt.dLat;
      const lng = g.lng + jt.dLng;
      out.push({ ...j, lat, lng, approx, km: kmBetween({ lat, lng }, FACTORY), region: regionOf(lat, lng) });
    }
    return out;
  }, [jobs, geo]);

  const notFound = useMemo(() => jobs.filter((j) => geo.get(j.key)?.precision === "none").length, [jobs, geo]);

  const base = useMemo(() => {
    const term = q.trim().toLowerCase();
    return placed.filter((j) => {
      if (category !== "all" && j.category !== category) return false;
      if (!inPeriod(j.date, period)) return false;
      if (term && !`${j.label} ${j.woLabel ?? ""} ${j.customer} ${j.site} ${j.contractor ?? ""}`.toLowerCase().includes(term)) return false;
      return true;
    });
  }, [placed, category, period, q]);
  const shown = useMemo(() => base.filter((j) => on[j.status]), [base, on]);
  const inView = (j: Pt) => !bounds || (j.lat >= bounds.s && j.lat <= bounds.n && j.lng >= bounds.w && j.lng <= bounds.e);
  const reportSet = useMemo(() => (scope === "all" ? shown : shown.filter(inView)), [shown, scope, bounds]); // eslint-disable-line react-hooks/exhaustive-deps
  const decidedSet = useMemo(() => (scope === "all" ? base : base.filter(inView)), [base, scope, bounds]); // eslint-disable-line react-hooks/exhaustive-deps
  const selected = placed.find((j) => j.id === sel) ?? null;

  // ---- map setup ----
  useEffect(() => {
    let dead = false;
    loadLeaflet()
      .then((L) => {
        if (dead || !mapDiv.current || mapRef.current) return;
        const map = L.map(mapDiv.current, { zoomControl: true, preferCanvas: false }).setView([-37.86, 145.08], 10);
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        }).addTo(map);
        ringLayer.current = L.layerGroup().addTo(map);
        pinLayer.current = L.layerGroup().addTo(map);
        const fac = L.divIcon({
          className: "",
          iconSize: [26, 26],
          iconAnchor: [13, 13],
          html: `<div title="${esc(FACTORY.label)}" style="width:26px;height:26px;border-radius:6px;background:#201f1c;border:2px solid #fdb930;color:#fdb930;font:800 13px/22px sans-serif;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,.4)">B</div>`,
        });
        L.marker([FACTORY.lat, FACTORY.lng], { icon: fac, zIndexOffset: 1000, keyboard: false })
          .bindTooltip(`${FACTORY.label} – ${FACTORY.address}, ${FACTORY.suburb}`)
          .addTo(map);
        const sync = () => {
          const b = map.getBounds();
          setBounds({ s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() });
        };
        map.on("moveend", sync);
        sync();
        mapRef.current = map;
        setMapErr("");
        setTimeout(() => map.invalidateSize(), 50);
      })
      .catch((e) => setMapErr(e.message));
    return () => {
      dead = true;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, []);

  // ---- pins ----
  const [mapReady, setMapReady] = useState(false);
  useEffect(() => {
    const t = setInterval(() => {
      if (mapRef.current) {
        setMapReady(true);
        clearInterval(t);
      }
    }, 100);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const L = window.L;
    const layer = pinLayer.current;
    if (!L || !layer || !mapReady) return;
    layer.clearLayers();
    const z = (s: MapStatus) => ({ lost: 0, complete: 100, pending: 200, quoted: 300 })[s];
    for (const j of shown) {
      const isSel = j.id === sel;
      const icon = L.divIcon({ className: "", iconSize: [32, 32], iconAnchor: [16, 16], html: pinSvg(j.status, isSel, j.approx) });
      L.marker([j.lat, j.lng], { icon, zIndexOffset: isSel ? 2000 : z(j.status), title: `${j.label} – ${j.site}` })
        .on("click", () => setSel(j.id))
        .addTo(layer);
    }
    if (!fittedOnce.current && shown.length) {
      fittedOnce.current = true;
      const metro = shown.filter((j) => j.km < 70);
      const use = metro.length >= 3 ? metro : shown;
      mapRef.current.fitBounds(L.latLngBounds(use.map((j) => [j.lat, j.lng])), { padding: [30, 30], maxZoom: 13 });
    }
  }, [shown, sel, mapReady]);

  useEffect(() => {
    const L = window.L;
    const layer = ringLayer.current;
    if (!L || !layer || !mapReady) return;
    layer.clearLayers();
    if (!rings) return;
    for (const km of [10, 25, 50]) {
      L.circle([FACTORY.lat, FACTORY.lng], { radius: km * 1000, color: "#d2452c", weight: 1.5, dashArray: "6 5", fill: false, interactive: false }).addTo(layer);
      L.marker([FACTORY.lat + km / 111.2, FACTORY.lng], {
        interactive: false,
        icon: L.divIcon({ className: "", iconSize: [44, 16], iconAnchor: [22, 16], html: `<div style="font:600 12px sans-serif;color:#d2452c;text-align:center;text-shadow:0 0 3px #fff,0 0 3px #fff">${km} km</div>` }),
      }).addTo(layer);
    }
  }, [rings, mapReady]);

  // The map has to re-measure itself whenever full screen or the side panel changes its size.
  useEffect(() => {
    const t = setTimeout(() => mapRef.current?.invalidateSize(), 60);
    return () => clearTimeout(t);
  }, [fullScreen, showPanel]);

  function flyTo(j: Pt) {
    setSel(j.id);
    mapRef.current?.flyTo([j.lat, j.lng], Math.max(mapRef.current.getZoom(), 13), { duration: 0.5 });
  }
  function fitShown() {
    const L = window.L;
    if (!L || !mapRef.current || !shown.length) return;
    mapRef.current.fitBounds(L.latLngBounds(shown.map((j) => [j.lat, j.lng])), { padding: [30, 30], maxZoom: 14 });
  }

  // ---- report numbers ----
  const sum = (a: Pt[], s: MapStatus) => a.filter((j) => j.status === s).reduce((t, j) => t + j.value, 0);
  const cnt = (a: Pt[], s: MapStatus) => a.filter((j) => j.status === s).length;
  const won = cnt(decidedSet, "pending") + cnt(decidedSet, "complete");
  const decided = won + cnt(decidedSet, "lost");
  const avgKm = reportSet.length ? reportSet.reduce((t, j) => t + j.km, 0) / reportSet.length : 0;
  const totalM2 = reportSet.reduce((t, j) => t + j.m2, 0);
  const statusesOn = ORDER.filter((s) => on[s]);
  const regions = REGIONS.map((r) => {
    const a = reportSet.filter((j) => j.region === r);
    return { r, a, total: a.reduce((t, j) => t + j.value, 0) };
  })
    .filter((x) => x.a.length)
    .sort((a, b) => b.total - a.total);
  const maxRegion = Math.max(1, ...regions.map((x) => x.total));
  const rows = [...reportSet].sort(
    sort === "value" ? (a, b) => b.value - a.value : sort === "km" ? (a, b) => a.km - b.km : (a, b) => b.date.localeCompare(a.date)
  );
  const nearby = selected
    ? base
        .filter((o) => o.id !== selected.id && o.status !== "lost")
        .map((o) => ({ o, k: kmBetween(o, selected) }))
        .filter((n) => n.k <= 5)
        .sort((a, b) => a.k - b.k)
        .slice(0, 5)
    : [];

  function exportCsv() {
    const qv = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const head = ["Quote", "Work order", "Customer", "Category", "Site", "Region", "Status", "Date", "m2", "Value ex GST", "Km from factory", "Contractor", "Location"];
    const body = rows.map((j) =>
      [j.label, j.woLabel ?? "", j.customer, j.category, j.site, j.region, STATUS_INFO[j.status].label, fmtDate(j.date), j.m2, j.value.toFixed(2), j.km.toFixed(1), j.contractor ?? "", j.approx ? "Suburb only" : "Address"]
        .map(qv)
        .join(",")
    );
    const blob = new Blob(["﻿" + [head.map(qv).join(","), ...body].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `Job map report ${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  const periodLabel = PERIODS.find((p) => p.v === period)?.label ?? "";
  const chip = (s: MapStatus) => (
    <button
      key={s}
      onClick={() => setOn((o) => ({ ...o, [s]: !o[s] }))}
      aria-pressed={on[s]}
      className={`inline-flex h-9 items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 text-sm font-medium ${on[s] ? "" : "opacity-45"}`}
    >
      <span dangerouslySetInnerHTML={{ __html: pinSvg(s, false, false).replace('width="32" height="32"', 'width="20" height="20"') }} />
      {STATUS_INFO[s].label}
      <span className="text-[var(--muted)]">{cnt(base, s)}</span>
    </button>
  );

  return (
    <div className={fullScreen ? "fixed inset-0 z-[45] flex flex-col gap-3 overflow-hidden bg-[var(--bg)] p-3" : "space-y-3"}>
      <style>{`@media print { @page { size: A4 portrait; margin: 12mm } .leaflet-container { display: none } }`}</style>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className={fullScreen ? "text-lg font-bold" : "text-2xl font-bold"}>Maps</h1>
          <p className={`text-sm text-[var(--muted)] print:hidden ${fullScreen ? "hidden" : ""}`}>Quotes and jobs pinned by status. Filter, zoom to an area and report on what&apos;s shown.</p>
          <p className="hidden text-sm print:block">
            {periodLabel} · {statusesOn.map((s) => STATUS_INFO[s].label).join(", ")} · {category === "all" ? "All customers" : category}
            {scope === "view" ? " · map area only" : ""}
            {q ? ` · “${q}”` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {ORDER.map(chip)}
          <select value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Period" className="h-9 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-sm">
            {PERIODS.map((p) => (
              <option key={p.v} value={p.v}>{p.label}</option>
            ))}
          </select>
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Customer type" className="h-9 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-sm">
            <option value="all">All customers</option>
            <option>Builder</option>
            <option>Retro Fit</option>
            <option>Private</option>
          </select>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search quote, customer, suburb"
            aria-label="Search"
            className="h-9 w-56 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-base sm:text-sm"
          />
          {fullScreen && (
            <button
              onClick={togglePanel}
              aria-pressed={showPanel}
              className={`h-9 rounded-md px-3 text-sm font-medium ${showPanel ? "bg-[#201f1c] text-white" : "border border-[var(--border)] hover:border-accent"}`}
            >
              {showPanel ? "Hide job & report panel" : "Show job & report panel"}
            </button>
          )}
          <button
            onClick={() => setFullScreen((f) => !f)}
            className={`h-9 rounded-md px-3 text-sm font-medium ${fullScreen ? "bg-[#201f1c] text-white" : "border border-[var(--border)] hover:border-accent"}`}
          >
            {fullScreen ? "Exit full screen (Esc)" : "⛶ Full screen"}
          </button>
        </div>
      </div>

      {(errors.length > 0 || geoMissingTable) && (
        <div className="rounded-md border border-[var(--bb-bad)] p-3 text-sm text-[var(--bb-bad)] print:hidden">
          {geoMissingTable ? "Run migration 0117_job_map_geocodes.sql in Supabase to turn on address lookups for the map. " : ""}
          {errors.join(" · ")}
        </div>
      )}
      {locating && (
        <div className="rounded-md border border-[var(--border)] bg-[var(--surface)] p-3 text-sm print:hidden">
          Placing addresses on the map: {locating.done} of {locating.total}
          {locating.note ? <span className="text-[var(--muted)]"> — {locating.note}</span> : <span className="text-[var(--muted)]"> (about one a second; only needed the first time)</span>}
        </div>
      )}

      <div
        className={
          fullScreen
            ? `grid min-h-0 flex-1 gap-3 ${showPanel ? "grid-rows-[minmax(0,1fr)_minmax(0,40%)] lg:grid-cols-[minmax(0,1fr)_410px] lg:grid-rows-1" : "grid-cols-1"}`
            : "grid gap-3 lg:grid-cols-[minmax(0,1fr)_410px] lg:items-start"
        }
      >
        <div
          className={`relative isolate overflow-hidden rounded-xl border border-[var(--border)] print:hidden ${
            fullScreen ? "h-full min-h-[300px]" : "h-[60vh] min-h-[360px] lg:h-[calc(100vh-210px)]"
          }`}
        >
          <div ref={mapDiv} className="absolute inset-0 z-0" />
          {mapErr && <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-[var(--muted)]">{mapErr}. Check the internet connection and reload.</div>}
          <div className="absolute right-3 top-3 z-[500] flex flex-col gap-2">
            <button onClick={fitShown} className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-semibold shadow">Show all</button>
            <button onClick={() => setRings((r) => !r)} aria-pressed={rings} className={`rounded-md border border-[var(--border)] px-3 py-2 text-sm font-semibold shadow ${rings ? "bg-[#201f1c] text-white" : "bg-[var(--surface)]"}`}>
              Distance rings
            </button>
          </div>
          {fullScreen && !showPanel && selected && (
            <div className="absolute bottom-8 left-1/2 z-[600] w-[min(380px,calc(100%-24px))] -translate-x-1/2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-sm shadow-lg">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold">
                  {selected.label}
                  {selected.woLabel ? <span className="font-normal text-[var(--muted)]"> · {selected.woLabel}</span> : null}
                </span>
                <span className="flex items-center gap-2">
                  <span className="rounded-full px-2 py-0.5 text-xs font-semibold text-white" style={{ background: STATUS_INFO[selected.status].color }}>
                    {STATUS_INFO[selected.status].label}
                  </span>
                  <button onClick={() => setSel(null)} aria-label="Close" className="px-1 text-lg leading-none text-[var(--muted)]">×</button>
                </span>
              </div>
              <div className="font-semibold">{selected.customer}</div>
              <div className="text-[var(--muted)]">{selected.site}</div>
              <div className="mt-1">
                {money(selected.value)} ex GST · {selected.m2.toLocaleString("en-AU")} m² · {STATUS_INFO[selected.status].dateLabel.toLowerCase()} {fmtDate(selected.date)} · {selected.km.toFixed(1)} km
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <Link href={`/dashboard/quotes/${selected.id}`} className="rounded-md bg-[#201f1c] px-3 py-1.5 font-semibold text-white">Open quote</Link>
                {selected.woId && <Link href={`/dashboard/work-orders/${selected.woId}`} className="rounded-md border border-[var(--border)] px-3 py-1.5 font-semibold">Work order</Link>}
                <button onClick={togglePanel} className="rounded-md border border-[var(--border)] px-3 py-1.5 font-semibold">Show panel</button>
              </div>
            </div>
          )}
          <div className="absolute bottom-6 left-2 z-[500] rounded bg-[var(--surface)]/90 px-2 py-1 text-xs text-[var(--muted)]">
            {shown.length} pinned
            {noAddress + notFound > 0 ? ` · ${noAddress + notFound} without a findable address` : ""}
          </div>
        </div>

        <div className={fullScreen ? (showPanel ? "min-h-0 space-y-3 overflow-y-auto" : "hidden print:block") : "space-y-3"}>
          {/* Selected job */}
          <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 print:hidden">
            {!selected ? (
              <p className="text-sm text-[var(--muted)]">Tap a pin to see the job.</p>
            ) : (
              <div className="space-y-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-lg font-bold">
                    {selected.label}
                    {selected.woLabel ? <span className="font-normal text-[var(--muted)]"> · {selected.woLabel}</span> : null}
                  </span>
                  <span className="rounded-full px-2.5 py-0.5 text-xs font-semibold text-white" style={{ background: STATUS_INFO[selected.status].color }}>
                    {STATUS_INFO[selected.status].label}
                  </span>
                </div>
                <div>
                  <div className="font-semibold">{selected.customer}</div>
                  <div className="text-[var(--muted)]">{selected.site}</div>
                  {selected.approx && <div className="text-xs text-[var(--bb-warn)]">Street address not found – pinned at the suburb.</div>}
                </div>
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
                  <dt className="text-[var(--muted)]">Value</dt>
                  <dd>{money(selected.value)} ex GST</dd>
                  <dt className="text-[var(--muted)]">Area</dt>
                  <dd>{selected.m2.toLocaleString("en-AU")} m²</dd>
                  <dt className="text-[var(--muted)]">{STATUS_INFO[selected.status].dateLabel}</dt>
                  <dd>{fmtDate(selected.date)}</dd>
                  <dt className="text-[var(--muted)]">Type</dt>
                  <dd>{selected.category} · {selected.jobType.toLowerCase()}</dd>
                  {selected.contractor && (
                    <>
                      <dt className="text-[var(--muted)]">Contractor</dt>
                      <dd>{selected.contractor}</dd>
                    </>
                  )}
                  <dt className="text-[var(--muted)]">From factory</dt>
                  <dd>{selected.km.toFixed(1)} km (straight line)</dd>
                </dl>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Link href={`/dashboard/quotes/${selected.id}`} className="rounded-md bg-[#201f1c] px-3 py-2 font-semibold text-white">Open quote</Link>
                  {selected.woId && (
                    <Link href={`/dashboard/work-orders/${selected.woId}`} className="rounded-md border border-[var(--border)] px-3 py-2 font-semibold">Work order</Link>
                  )}
                  <a
                    href={`https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(`${FACTORY.address}, ${FACTORY.suburb} VIC`)}&destination=${encodeURIComponent(`${selected.site}, VIC`)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-md border border-[var(--border)] px-3 py-2 font-semibold"
                  >
                    Directions
                  </a>
                </div>
                {nearby.length > 0 && (
                  <div className="pt-2">
                    <div className="mb-1 text-xs font-semibold text-[var(--muted)]">Within 5 km – handy for grouping installs and deliveries</div>
                    <ul>
                      {nearby.map(({ o, k }) => (
                        <li key={o.id}>
                          <button onClick={() => flyTo(o)} className="flex w-full items-center justify-between gap-2 border-t border-[var(--border)] py-1.5 text-left">
                            <span className="flex items-center gap-2">
                              <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: STATUS_INFO[o.status].color }} />
                              {o.label} · {o.suburb || o.site}
                            </span>
                            <span className="whitespace-nowrap text-[var(--muted)]">{k.toFixed(1)} km</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Report */}
          <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold">Report</h2>
              <div className="inline-flex overflow-hidden rounded-md border border-[var(--border)] text-sm print:hidden" role="group" aria-label="Report on">
                {(["all", "view"] as const).map((s) => (
                  <button key={s} onClick={() => setScope(s)} aria-pressed={scope === s} className={`px-3 py-1.5 ${scope === s ? "bg-[#201f1c] text-white" : ""}`}>
                    {s === "all" ? "All filtered" : "Map area only"}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {statusesOn.map((s) => (
                <div key={s} className="rounded-lg border border-[var(--border)] p-2.5">
                  <div className="text-xs text-[var(--muted)]">{s === "quoted" ? "Open quotes" : s === "pending" ? "Pending (accepted)" : s === "complete" ? "Completed" : "Lost"}</div>
                  <div className="text-xl font-bold" style={{ color: STATUS_INFO[s].color }}>{kmoney(sum(reportSet, s))}</div>
                  <div className="text-xs text-[var(--muted)]">{cnt(reportSet, s)} {s === "lost" || s === "quoted" ? "quotes" : "jobs"}</div>
                </div>
              ))}
              <div className="rounded-lg border border-[var(--border)] p-2.5">
                <div className="text-xs text-[var(--muted)]">Win rate</div>
                <div className="text-xl font-bold">{decided ? `${Math.round((won / decided) * 100)}%` : "—"}</div>
                <div className="text-xs text-[var(--muted)]">{won} won of {decided} decided</div>
              </div>
              <div className="rounded-lg border border-[var(--border)] p-2.5">
                <div className="text-xs text-[var(--muted)]">Avg distance</div>
                <div className="text-xl font-bold">{avgKm.toFixed(1)} km</div>
                <div className="text-xs text-[var(--muted)]">{reportSet.length} jobs · {totalM2.toLocaleString("en-AU")} m²</div>
              </div>
            </div>

            <h3 className="mb-2 mt-4 text-sm font-semibold">Value by region</h3>
            {regions.length ? (
              <div className="space-y-1.5">
                {regions.map((x) => (
                  <div key={x.r} className="grid grid-cols-[9em_minmax(0,1fr)_4.5em] items-center gap-2 text-xs">
                    <span>
                      {x.r} <span className="text-[var(--muted)]">({x.a.length})</span>
                    </span>
                    <div className="flex h-3.5 overflow-hidden rounded" style={{ width: `${(x.total / maxRegion) * 100}%`, background: "var(--bb-grid)" }}>
                      {statusesOn.map((s) => {
                        const v = sum(x.a, s);
                        return v ? <i key={s} title={`${STATUS_INFO[s].label} ${money(v)}`} style={{ width: `${(v / (x.total || 1)) * 100}%`, background: STATUS_INFO[s].color }} /> : null;
                      })}
                    </div>
                    <span className="text-right tabular-nums">{kmoney(x.total)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-[var(--muted)]">No jobs match. Widen the filters or zoom out.</p>
            )}

            <div className="mb-2 mt-4 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Jobs ({rows.length})</h3>
              <div className="flex gap-2 print:hidden">
                <select value={sort} onChange={(e) => setSort(e.target.value as any)} aria-label="Sort" className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm">
                  <option value="date">Newest</option>
                  <option value="value">Value</option>
                  <option value="km">Distance</option>
                </select>
                <button onClick={exportCsv} className="rounded-md border border-[var(--border)] px-2.5 py-1 text-sm font-semibold">Export CSV</button>
                <button onClick={() => window.print()} className="rounded-md border border-[var(--border)] px-2.5 py-1 text-sm font-semibold">Print / PDF</button>
              </div>
            </div>
            <div className="max-h-[420px] overflow-auto print:max-h-none print:overflow-visible">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-[var(--surface)] text-left text-[var(--muted)]">
                  <tr>
                    <th className="py-1.5 pr-2">Quote</th>
                    <th className="py-1.5 pr-2">Site</th>
                    <th className="py-1.5 pr-2">Status</th>
                    <th className="py-1.5 pr-2 text-right">Value</th>
                    <th className="py-1.5 text-right">km</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 500).map((j) => (
                    <tr key={j.id} onClick={() => flyTo(j)} className={`cursor-pointer border-t border-[var(--border)] ${j.id === sel ? "bg-[var(--bb-grid)]" : ""}`}>
                      <td className="py-1.5 pr-2 font-semibold">{j.label}</td>
                      <td className="py-1.5 pr-2">
                        {j.suburb || j.site}
                        <div className="text-[var(--muted)]">{j.customer}</div>
                      </td>
                      <td className="py-1.5 pr-2">
                        <span className="whitespace-nowrap" style={{ color: STATUS_INFO[j.status].color }}>● {STATUS_INFO[j.status].label}</span>
                      </td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{money(j.value)}</td>
                      <td className="py-1.5 text-right tabular-nums">{j.km.toFixed(0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length > 500 && <p className="pt-2 text-xs text-[var(--muted)]">Showing the first 500. Export CSV for all {rows.length}.</p>}
            </div>
            <p className="mt-3 text-xs text-[var(--muted)] print:hidden">
              Values are quote totals ex GST. Win rate counts accepted and completed quotes against lost ones. The map covers the last {monthsBack} months.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
