import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { quoteTotals } from "@/lib/quoteTotals";
import { unacceptedOptionLineIds } from "@/lib/quoteOptions";
import { siteAddress } from "@/lib/siteAddress";
import { quoteLabel } from "@/lib/quoteLabel";
import { geoKey, type GeoHit, type MapJob, type MapStatus } from "@/lib/jobMap";
import JobMap from "./JobMap";

export const dynamic = "force-dynamic";

/** How far back the map reaches (the page's period filter works within this). */
const MONTHS_BACK = 24;

/** Maps: every quote and job pinned by status, with a report on what's shown. Office and admin users only. */
export default async function MapsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: me } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (me?.role !== "admin" && me?.role !== "office") redirect("/dashboard");

  const since = new Date();
  since.setMonth(since.getMonth() - MONTHS_BACK);
  const sinceIso = `${since.getFullYear()}-${String(since.getMonth() + 1).padStart(2, "0")}-01`;

  const { data: projects, error: pErr } = await supabase
    .from("projects")
    .select("*, customers(name, category, discount_pct)")
    .eq("archived", false)
    .gte("entry_date", sinceIso)
    .in("outcome", ["Open", "Accepted", "Complete", "Lost"]);
  const ids = ((projects ?? []) as any[]).map((p) => p.id);

  // Read lines and work orders whole (as the Sales Report does) — a long list of ids would overflow the request URL.
  const [lines, workOrders, geos] = await Promise.all([
    supabase
      .from("project_lines")
      .select("*, parts(coverage_m2, supply_charge_per_pack, supply_install_rate_per_m2, price_retail, price_trade, price_regency)"),
    supabase.from("work_orders").select("id, wo_number, project_id, archived, completed_date, entry_date, subcontractors(name)"),
    supabase.from("job_geocodes").select("key, lat, lng, precision"),
  ]);
  const idSet = new Set(ids);

  const excluded = await unacceptedOptionLineIds(supabase);
  const linesBy = new Map<string, any[]>();
  for (const l of (lines.data ?? []) as any[]) {
    if (!idSet.has(l.project_id) || excluded.has(l.id)) continue;
    linesBy.set(l.project_id, [...(linesBy.get(l.project_id) ?? []), l]);
  }
  const wosBy = new Map<string, any[]>();
  for (const w of (workOrders.data ?? []) as any[]) {
    if (w.archived || !idSet.has(w.project_id)) continue;
    wosBy.set(w.project_id, [...(wosBy.get(w.project_id) ?? []), w]);
  }

  const jobs: MapJob[] = ((projects ?? []) as any[]).map((p) => {
    const pl = linesBy.get(p.id) ?? [];
    const wos = (wosBy.get(p.id) ?? []).sort((a, b) => String(a.wo_number ?? "").localeCompare(String(b.wo_number ?? "")));
    const allDone = wos.length > 0 && wos.every((w) => w.completed_date);
    let status: MapStatus = "quoted";
    if (p.outcome === "Lost") status = "lost";
    else if (p.outcome === "Complete" || (p.outcome === "Accepted" && allDone)) status = "complete";
    else if (p.outcome === "Accepted") status = "pending";
    const doneDate = wos.map((w) => w.completed_date).filter(Boolean).sort().pop() as string | undefined;
    const date =
      status === "complete" ? doneDate || String(p.accepted_at || p.entry_date).slice(0, 10) : status === "pending" ? String(p.accepted_at || p.entry_date).slice(0, 10) : p.entry_date;
    const m2 = pl.reduce((s, l) => s + ((l.parts?.coverage_m2 ?? 0) > 0 ? Number(l.qty_m2) || 0 : 0), 0);
    const wo = wos[0];
    return {
      id: p.id,
      label: quoteLabel(p),
      woLabel: wo ? (wo.wo_number ? String(wo.wo_number) : `QW${p.quote_number}${p.revision_letter ? `-${p.revision_letter}` : ""}`) : null,
      woId: wo?.id ?? null,
      customer: p.customers?.name || "—",
      category: p.category || p.customers?.category || "Private",
      jobType: p.job_type || "",
      site: siteAddress(p),
      address: p.address || "",
      suburb: p.suburb || "",
      status,
      value: Math.round(quoteTotals(p, pl).ex * 100) / 100,
      m2: Math.round(m2),
      date: date || p.entry_date,
      entryDate: p.entry_date,
      contractor: wos.map((w) => w.subcontractors?.name).filter(Boolean).join(", ") || null,
      key: geoKey(p.address, p.suburb),
    };
  });

  const errors = [pErr, lines.error, workOrders.error].filter(Boolean).map((e: any) => e.message as string);
  const geoMissingTable = !!geos.error;

  return (
    <JobMap
      jobs={jobs.filter((j) => j.address || j.suburb)}
      noAddress={jobs.filter((j) => !j.address && !j.suburb).length}
      geocodes={(geos.data ?? []) as GeoHit[]}
      geoMissingTable={geoMissingTable}
      monthsBack={MONTHS_BACK}
      errors={errors}
    />
  );
}
