import Link from "next/link";
import { fieldSalesContext } from "@/lib/fieldSalesServer";
import { addDays, dmy, fmtHours, offSiteMinutes, pctOf, staffName, ui, weekTargetMinutes, type Visit, type WeekPlan } from "@/lib/fieldSales";
import { FieldHeader, SetupNote, Stat, TargetBar } from "./Shared";
import WeekBoard from "./WeekBoard";

export const dynamic = "force-dynamic";

/** Sales Drive > This week: the rep's stops, off-site time v target, follow-ups and next week's plan. */
export default async function FieldSalesWeekPage({ searchParams }: { searchParams: { rep?: string; week?: string } }) {
  const ctx = await fieldSalesContext(searchParams);
  const { supabase, staff, repId, week, userId } = ctx;
  const repName = staffName(staff, repId);
  const header = (
    <FieldHeader
      title="Sales Drive"
      subtitle={`${repName}'s week out on the road engaging builders.`}
      staff={staff}
      repId={repId}
      week={week}
      showWeek
      actions={
        <Link className={ui.btnPrimary} href={`/dashboard/field-sales/plan?rep=${repId}&week=${addDays(week, 7)}`}>
          Plan next week
        </Link>
      }
    />
  );
  if (!ctx.ready) return (<div>{header}<SetupNote error={ctx.setupError} /></div>);

  const weekEnd = addDays(week, 6);
  const nextWeek = addDays(week, 7);
  const [{ data: plan }, { data: visitRows }, { data: prospectRows }, { data: tasks }, { data: nextPlan }, { data: nextVisits }, { data: newProspects }] = await Promise.all([
    supabase.from("sales_week_plans").select("*").eq("rep_id", repId).eq("week_start", week).maybeSingle(),
    supabase.from("sales_visits").select("*, sales_prospects(name, stage, builder_type)").eq("rep_id", repId).gte("visit_date", week).lte("visit_date", weekEnd),
    supabase.from("sales_prospects").select("id, name, office_address, office_suburb, stage").eq("archived", false).order("name"),
    supabase
      .from("crm_tasks")
      .select("id, title, due_date, prospect_id, sales_prospects(name)")
      .eq("assigned_to", repId)
      .eq("done", false)
      .not("prospect_id", "is", null)
      .lte("due_date", addDays(weekEnd, 14))
      .order("due_date"),
    supabase.from("sales_week_plans").select("*").eq("rep_id", repId).eq("week_start", nextWeek).maybeSingle(),
    supabase.from("sales_visits").select("duration_min, travel_min, status").eq("rep_id", repId).gte("visit_date", nextWeek).lte("visit_date", addDays(nextWeek, 6)),
    supabase.from("sales_visits").select("prospect_id, stage_after, outcome").eq("rep_id", repId).eq("status", "Done").gte("visit_date", week).lte("visit_date", weekEnd),
  ]);
  const visits = (visitRows ?? []) as Visit[];
  const p = plan as WeekPlan | null;
  const { targetMin, pct: targetPct, workMin } = weekTargetMinutes(p);
  const actualMin = visits.reduce((s, v) => s + offSiteMinutes(v, "actual"), 0);
  const plannedMin = visits.reduce((s, v) => s + offSiteMinutes(v, "planned"), 0);
  const actualPct = pctOf(actualMin, workMin);
  const done = visits.filter((v) => v.status === "Done");
  const missed = visits.filter((v) => v.status === "Missed");
  const stillPlanned = visits.filter((v) => v.status === "Planned");
  const buildersSeen = new Set(done.map((v) => v.prospect_id).filter(Boolean)).size;
  const wantsQuote = ((newProspects ?? []) as any[]).filter((v) => v.outcome === "Wants a quote").length;

  const np = nextPlan as WeekPlan | null;
  const nextMin = ((nextVisits ?? []) as any[]).reduce((s, v) => s + (v.status === "Cancelled" ? 0 : (v.duration_min || 0) + (v.travel_min || 0)), 0);
  const nextT = weekTargetMinutes(np);

  return (
    <div>
      {header}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className={ui.card}>
          <div className="text-xs text-[var(--muted)]">Time off site</div>
          <div className={`mt-1 text-2xl font-bold ${actualPct >= targetPct ? "text-[var(--bb-good)]" : ""}`}>
            {actualPct}% <span className="text-sm font-normal text-[var(--muted)]">target {targetPct}%</span>
          </div>
          <div className="mt-2">
            <TargetBar pct={actualPct} target={targetPct} />
          </div>
          <div className="mt-1.5 text-xs text-[var(--muted)]">
            {fmtHours(actualMin)} of {fmtHours(targetMin)} target · {fmtHours(plannedMin)} planned
          </div>
        </div>
        <Stat label="Visits done" value={<>{done.length} <span className="text-sm font-normal text-[var(--muted)]">of {visits.length} planned</span></>} sub={`${missed.length} missed · ${stillPlanned.length} still to go`} />
        <Stat label="Builders seen" value={buildersSeen} sub="Known builders with a done visit" />
        <Stat label="Quote requests from visits" value={wantsQuote} sub="Outcome: wants a quote" />
      </div>

      <section className={ui.card + " mt-4"}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold">This week&apos;s stops</h2>
          {p && <span className="text-xs text-[var(--muted)]">Plan: {p.status}</span>}
        </div>
        <WeekBoard week={week} visits={visits} repId={repId} userId={userId} prospects={(prospectRows ?? []) as any} mode="week" />
      </section>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className={ui.card}>
          <h2 className="mb-2 font-bold">Follow-ups from visits</h2>
          {((tasks ?? []) as any[]).length === 0 ? (
            <p className="text-sm text-[var(--muted)]">None due. Follow-ups made when a visit is recorded show here and in {repName}&apos;s CRM &ldquo;My day&rdquo;.</p>
          ) : (
            <ul className="divide-y divide-[var(--border)] text-sm">
              {((tasks ?? []) as any[]).map((t) => (
                <li key={t.id} className="flex justify-between gap-3 py-2">
                  <span>
                    {t.title}
                    {t.sales_prospects?.name && (
                      <>
                        {" · "}
                        <Link className="text-accent hover:underline" href={`/dashboard/field-sales/prospects/${t.prospect_id}`}>
                          {t.sales_prospects.name}
                        </Link>
                      </>
                    )}
                  </span>
                  <span className={t.due_date < ctx.today ? "font-semibold text-[var(--bb-bad)]" : "text-[var(--muted)]"}>{t.due_date <= ctx.today ? (t.due_date < ctx.today ? "Overdue" : "Today") : dmy(t.due_date)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className={ui.card}>
          <h2 className="mb-2 font-bold">Next week&apos;s plan</h2>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className={`${ui.pill} ${np?.status === "Approved" ? "bg-[#e6f4ea] text-[#1f6b35] border-[#b7dfc2]" : np?.status === "Submitted" ? "bg-[#e8f0fe] text-[#1e4fbf] border-[#bcd0fb]" : "bg-[#fff4d6] text-[#7a5a0f] border-[#f3d48a]"}`}>
              {np?.status ?? "Not started"}
            </span>
            <span>
              {((nextVisits ?? []) as any[]).length} stops · {fmtHours(nextMin)} off site planned · {pctOf(nextMin, nextT.workMin)}% (target {nextT.pct}%)
            </span>
          </div>
          <p className="mt-2 text-sm text-[var(--muted)]">Due Friday 3:00 pm. Submitting it sends it to the office for review.</p>
          <Link className={ui.btn + " mt-3 inline-block"} href={`/dashboard/field-sales/plan?rep=${repId}&week=${nextWeek}`}>
            Open next week&apos;s plan
          </Link>
        </section>
      </div>
    </div>
  );
}
