import Link from "next/link";
import { fieldSalesContext } from "@/lib/fieldSalesServer";
import { addDays, dayLabel, fmtHours, hhmm, offSiteMinutes, pctOf, staffName, visitPlace, visitTitle, weekTargetMinutes, type Visit, type WeekPlan } from "@/lib/fieldSales";
import { SetupNote, StatusPill, TargetBar } from "../Shared";
import AddTodayStop from "./AddTodayStop";

export const dynamic = "force-dynamic";

/** Phone screen: today's stops for the rep (the signed-in user unless ?rep= is given). */
export default async function TodayPage({ searchParams }: { searchParams: { rep?: string; day?: string } }) {
  const ctx = await fieldSalesContext(searchParams);
  if (!ctx.ready) return <SetupNote error={ctx.setupError} />;
  const { supabase, repId, staff, userId } = ctx;
  const day = searchParams.day && /^\d{4}-\d{2}-\d{2}$/.test(searchParams.day) ? searchParams.day : ctx.today;
  const week = ctx.week;

  const [{ data: weekVisits }, { data: plan }, { data: prospects }] = await Promise.all([
    supabase.from("sales_visits").select("*, sales_prospects(name, stage, builder_type)").eq("rep_id", repId).gte("visit_date", week).lte("visit_date", addDays(week, 6)),
    supabase.from("sales_week_plans").select("*").eq("rep_id", repId).eq("week_start", week).maybeSingle(),
    supabase.from("sales_prospects").select("id, name, office_address, office_suburb, stage").eq("archived", false).order("name"),
  ]);
  const all = (weekVisits ?? []) as Visit[];
  const { workMin, pct } = weekTargetMinutes(plan as WeekPlan | null);
  const weekPct = pctOf(all.reduce((s, v) => s + offSiteMinutes(v, "actual"), 0), workMin);
  const list = all.filter((v) => v.visit_date === day).sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)));
  const next = list.find((v) => v.status === "Planned");

  return (
    <div className="mx-auto max-w-md">
      <div className="rounded-xl bg-[#16213a] p-4 text-white">
        <div className="flex items-center justify-between text-sm text-[#cbd5e1]">
          <span>Field sales · {staffName(staff, repId)}</span>
          <Link className="text-[#cbd5e1] underline" href={`/dashboard/field-sales?rep=${repId}`}>
            Week view
          </Link>
        </div>
        <div className="mt-1 flex items-center justify-between">
          <Link className="px-2 text-lg text-[#cbd5e1]" href={`?rep=${repId}&day=${addDays(day, -1)}`} aria-label="Previous day">
            ‹
          </Link>
          <h1 className="text-xl font-bold">{day === ctx.today ? `Today · ${dayLabel(day)}` : dayLabel(day)}</h1>
          <Link className="px-2 text-lg text-[#cbd5e1]" href={`?rep=${repId}&day=${addDays(day, 1)}`} aria-label="Next day">
            ›
          </Link>
        </div>
        <div className="mt-3 text-sm text-[#cbd5e1]">
          This week off site: {weekPct}% of {pct}%
        </div>
        <div className="mt-1.5">
          <TargetBar pct={weekPct} target={pct} />
        </div>
      </div>

      <div className="mt-3 flex flex-col gap-2.5">
        {list.map((v) => {
          const isNext = v.id === next?.id;
          return (
            <Link
              key={v.id}
              href={`/dashboard/field-sales/visit/${v.id}`}
              className={`block rounded-xl border bg-[var(--surface)] p-3.5 ${isNext ? "border-2 border-accent" : "border-[var(--border)]"}`}
            >
              <div className="flex justify-between text-sm text-[var(--muted)]">
                <span>
                  {hhmm(v.start_time)} · {v.visit_type}
                </span>
                {isNext ? <span className="font-semibold text-accent">{v.checkin_at ? "Checked in" : "Next"}</span> : <StatusPill status={v.status} />}
              </div>
              <div className="mt-0.5 font-semibold">{visitTitle(v)}</div>
              <div className="text-sm text-[var(--muted)]">
                {[visitPlace(v), v.meeting_with ? `see ${v.meeting_with}` : "", v.status === "Done" ? fmtHours(offSiteMinutes(v, "actual")) : ""].filter(Boolean).join(" · ")}
              </div>
              {isNext && <div className="mt-2 rounded-lg bg-accent py-2.5 text-center font-semibold text-white">{v.checkin_at ? "Check out" : "Check in"}</div>}
            </Link>
          );
        })}
        {list.length === 0 && <p className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--muted)]">No stops planned for this day.</p>}
        <AddTodayStop repId={repId} userId={userId} day={day} prospects={(prospects ?? []) as any} />
        <Link href={`/dashboard/field-sales/spotted?rep=${repId}`} className="block rounded-xl bg-[#ea580c] py-3.5 text-center font-semibold text-white">
          + Spotted a site
        </Link>
      </div>
    </div>
  );
}
