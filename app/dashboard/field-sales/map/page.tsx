import { fieldSalesContext } from "@/lib/fieldSalesServer";
import { geoKey, type GeoHit } from "@/lib/jobMap";
import { addDays, estValue, type Prospect } from "@/lib/fieldSales";
import { FieldHeader, SetupNote } from "../Shared";
import SalesMap, { type MapProspect, type MapSite, type MapOurJob, type MapVisit } from "./SalesMap";

export const dynamic = "force-dynamic";

/** Field Sales > Map: builders by stage, their sites, our jobs and the rep's visits on one map, with a day planner. */
export default async function SalesMapPage({ searchParams }: { searchParams: { rep?: string; focus?: string } }) {
  const ctx = await fieldSalesContext(searchParams);
  const { supabase, staff, repId, userId, today } = ctx;
  const header = <FieldHeader title="Sales map" subtitle="Builders, their sites and our jobs on one map. Pick pins to build a day." staff={staff} repId={repId} />;
  if (!ctx.ready) return (<div>{header}<SetupNote error={ctx.setupError} /></div>);

  const since = addDays(today, -365);
  const [{ data: pRows }, { data: sRows }, { data: vRows }, { data: jobs }, { data: geos }] = await Promise.all([
    supabase.from("sales_prospects").select("*").eq("archived", false),
    supabase.from("sales_sites").select("*, sales_prospects(name, stage)"),
    supabase.from("sales_visits").select("id, prospect_id, visit_date, status, checkin_lat, checkin_lng, place_label, visit_type, sales_prospects(name)").eq("rep_id", repId).gte("visit_date", addDays(today, -30)),
    supabase.from("projects").select("id, quote_number, revision_letter, outcome, address, suburb, entry_date, customers(name)").eq("archived", false).in("outcome", ["Accepted", "Complete"]).gte("entry_date", since),
    supabase.from("job_geocodes").select("key, lat, lng, precision"),
  ]);
  const lastVisit: Record<string, string> = {};
  for (const v of (vRows ?? []) as any[]) if (v.status === "Done" && v.prospect_id && (!lastVisit[v.prospect_id] || v.visit_date > lastVisit[v.prospect_id])) lastVisit[v.prospect_id] = v.visit_date;
  const { data: allDone } = await supabase.from("sales_visits").select("prospect_id, visit_date").eq("status", "Done").not("prospect_id", "is", null);
  for (const v of (allDone ?? []) as any[]) if (!lastVisit[v.prospect_id] || v.visit_date > lastVisit[v.prospect_id]) lastVisit[v.prospect_id] = v.visit_date;

  const prospects: MapProspect[] = ((pRows ?? []) as Prospect[])
    .filter((p) => p.office_address || p.office_suburb)
    .map((p) => ({
      id: p.id,
      name: p.name,
      stage: p.stage,
      rating: p.rating,
      builderType: p.builder_type,
      buildsPerYear: p.builds_per_year,
      value: estValue(p),
      lastVisit: lastVisit[p.id] ?? null,
      address: p.office_address || "",
      suburb: p.office_suburb || "",
      key: geoKey(p.office_address, p.office_suburb),
    }));
  const sites: MapSite[] = ((sRows ?? []) as any[]).map((s) => ({
    id: s.id,
    prospectId: s.prospect_id,
    name: s.sales_prospects?.name || s.sign_builder_name || "Unknown builder",
    stage: s.sales_prospects?.stage || "Target",
    lat: s.lat,
    lng: s.lng,
    address: s.address || "",
    suburb: s.suburb || "",
    lots: s.lots,
    buildStage: s.build_stage,
    key: geoKey(s.address, s.suburb),
  }));
  const ourJobs: MapOurJob[] = ((jobs ?? []) as any[])
    .filter((j) => j.address || j.suburb)
    .map((j) => ({ id: j.id, label: `Q${j.quote_number}${j.revision_letter ? `-${j.revision_letter}` : ""}`, customer: j.customers?.name || "—", outcome: j.outcome, key: geoKey(j.address, j.suburb) }));
  const visits: MapVisit[] = ((vRows ?? []) as any[])
    .filter((v) => v.status === "Done" && v.checkin_lat != null)
    .map((v) => ({ id: v.id, lat: v.checkin_lat, lng: v.checkin_lng, title: v.sales_prospects?.name || v.place_label || v.visit_type, date: v.visit_date }));

  const { data: options } = await supabase.from("sales_prospects").select("id, name, office_address, office_suburb, stage").eq("archived", false).order("name");

  return (
    <div>
      {header}
      <SalesMap
        prospects={prospects}
        sites={sites}
        ourJobs={ourJobs}
        visits={visits}
        geocodes={(geos ?? []) as GeoHit[]}
        repId={repId}
        userId={userId}
        today={today}
        focus={searchParams.focus ?? null}
        prospectOptions={(options ?? []) as any}
      />
    </div>
  );
}
