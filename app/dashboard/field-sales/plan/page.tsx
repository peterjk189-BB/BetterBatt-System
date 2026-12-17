import { fieldSalesContext } from "@/lib/fieldSalesServer";
import { addDays, mondayOf, staffName, ui, type Visit, type WeekPlan } from "@/lib/fieldSales";
import { FieldHeader, SetupNote } from "../Shared";
import WeekBoard from "../WeekBoard";
import PlanControls from "./PlanControls";

export const dynamic = "force-dynamic";

/** Field Sales > Plan a week: the rep lays out next week's stops and submits them for review. */
export default async function PlanWeekPage({ searchParams }: { searchParams: { rep?: string; week?: string } }) {
  // With no week chosen, planning is for next week.
  const ctx = await fieldSalesContext({ ...searchParams, week: searchParams.week });
  const week = searchParams.week ? ctx.week : addDays(mondayOf(ctx.today), 7);
  const { supabase, staff, repId, userId } = ctx;
  const header = (
    <FieldHeader title="Plan a week" subtitle={`${staffName(staff, repId)}'s stops for the week. Due Friday 3:00 pm the week before.`} staff={staff} repId={repId} week={week} showWeek />
  );
  if (!ctx.ready) return (<div>{header}<SetupNote error={ctx.setupError} /></div>);

  const [{ data: plan }, { data: visitRows }, { data: prospectRows }] = await Promise.all([
    supabase.from("sales_week_plans").select("*").eq("rep_id", repId).eq("week_start", week).maybeSingle(),
    supabase.from("sales_visits").select("*, sales_prospects(name, stage, builder_type)").eq("rep_id", repId).gte("visit_date", week).lte("visit_date", addDays(week, 6)),
    supabase.from("sales_prospects").select("id, name, office_address, office_suburb, stage").eq("archived", false).order("name"),
  ]);
  const visits = (visitRows ?? []) as Visit[];
  const p = plan as WeekPlan | null;
  const locked = p?.status === "Approved" || p?.status === "Submitted";

  return (
    <div>
      {header}
      <PlanControls
        plan={p}
        visits={visits}
        repId={repId}
        userId={userId}
        week={week}
        canReview={ctx.isAdmin || userId !== repId}
        reviewerName={p?.reviewed_by ? staffName(staff, p.reviewed_by) : null}
      />
      <section className={ui.card + " mt-4"}>
        <WeekBoard week={week} visits={visits} repId={repId} userId={userId} prospects={(prospectRows ?? []) as any} mode="plan" locked={locked} />
        {locked && <p className="mt-2 text-sm text-[var(--muted)]">The plan is {p?.status?.toLowerCase()}. Re-open it to change stops.</p>}
      </section>
    </div>
  );
}
