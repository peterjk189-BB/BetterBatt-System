import Link from "next/link";
import { fieldSalesContext } from "@/lib/fieldSalesServer";
import { quoteTotals } from "@/lib/quoteTotals";
import { countedLines } from "@/lib/quoteOptions";
import {
  COST_PER_KM,
  PROSPECT_STAGES,
  STAGE_COLOR,
  addDays,
  dayLabel,
  kmoney,
  money,
  offSiteMinutes,
  pctOf,
  staffName,
  ui,
  weekTargetMinutes,
  type Prospect,
  type Visit,
  type WeekPlan,
} from "@/lib/fieldSales";
import { FieldHeader, SetupNote, Stat } from "../Shared";
import ReportTools from "./ReportTools";

export const dynamic = "force-dynamic";

/** Sales Drive > Reports: is the time off site turning into builders and revenue? */
export default async function FieldReportsPage({ searchParams }: { searchParams: { rep?: string; weeks?: string } }) {
  const ctx = await fieldSalesContext(searchParams);
  const { supabase, staff, repId, week: thisWeek } = ctx;
  const weeks = Math.min(52, Math.max(4, Number(searchParams.weeks) || 12));
  const header = (
    <FieldHeader
      title="Sales Drive reports"
      subtitle={`Is ${staffName(staff, repId)}'s time off site turning into new builders and revenue?`}
      staff={staff}
      repId={repId}
      actions={<ReportTools weeks={weeks} />}
    />
  );
  if (!ctx.ready) return (<div>{header}<SetupNote error={ctx.setupError} /></div>);

  const from = addDays(thisWeek, -7 * (weeks - 1));
  const to = addDays(thisWeek, 6);
  const [{ data: vRows }, { data: plans }, { data: pRows }, { data: firstVisits }] = await Promise.all([
    supabase.from("sales_visits").select("*, sales_prospects(name, stage, builder_type)").eq("rep_id", repId).gte("visit_date", from).lte("visit_date", to),
    supabase.from("sales_week_plans").select("*").eq("rep_id", repId).gte("week_start", from).lte("week_start", thisWeek),
    supabase.from("sales_prospects").select("*").eq("owner_id", repId),
    supabase.from("sales_visits").select("prospect_id, visit_date").eq("status", "Done").not("prospect_id", "is", null).order("visit_date"),
  ]);
  const visits = (vRows ?? []) as Visit[];
  const prospects = (pRows ?? []) as Prospect[];
  const planBy = new Map(((plans ?? []) as WeekPlan[]).map((p) => [p.week_start, p]));

  // Weekly off-site %
  const weekRows = Array.from({ length: weeks }, (_, i) => addDays(from, i * 7)).map((wk) => {
    const vs = visits.filter((v) => v.visit_date >= wk && v.visit_date <= addDays(wk, 6));
    const t = weekTargetMinutes(planBy.get(wk) ?? null);
    const actual = vs.reduce((s, v) => s + offSiteMinutes(v, "actual"), 0);
    const planned = vs.reduce((s, v) => s + offSiteMinutes(v, "planned"), 0);
    return { wk, pct: pctOf(actual, t.workMin), plannedPct: pctOf(planned, t.workMin), target: t.pct, visits: vs.filter((v) => v.status === "Done").length, current: wk === thisWeek };
  });
  const past = weekRows.filter((w) => !w.current);
  const avgPct = past.length ? Math.round(past.reduce((s, w) => s + w.pct, 0) / past.length) : 0;
  const hit = past.filter((w) => w.pct >= w.target).length;
  const done = visits.filter((v) => v.status === "Done");
  const missedNoReason = visits.filter((v) => v.status === "Missed" && !v.missed_reason).length;
  const missed = visits.filter((v) => v.status === "Missed").length;

  // New builders met = first-ever done visit falls in the period.
  const first = new Map<string, string>();
  for (const v of (firstVisits ?? []) as any[]) if (!first.has(v.prospect_id)) first.set(v.prospect_id, v.visit_date);
  const newMet = [...first.entries()].filter(([id, d]) => d >= from && d <= to && done.some((v) => v.prospect_id === id)).length;

  // Results from builders this rep brought in (prospects they own that became customers).
  const custIds = prospects.filter((p) => p.customer_id).map((p) => p.customer_id!) as string[];
  const custToProspect = new Map(prospects.filter((p) => p.customer_id).map((p) => [p.customer_id!, p]));
  let results: { prospect: Prospect; quotes: number; won: number; wonValue: number; quotedValue: number; firstWon: string | null; visits: number }[] = [];
  if (custIds.length) {
    const { data: projs } = await supabase
      .from("projects")
      .select("*, customers(name, category, discount_pct)")
      .in("customer_id", custIds)
      .eq("archived", false);
    const ids = ((projs ?? []) as any[]).map((p) => p.id);
    const { data: lines } = ids.length
      ? await supabase.from("project_lines").select("*, parts(coverage_m2, supply_charge_per_pack, supply_install_rate_per_m2, price_retail, price_trade, price_regency)").in("project_id", ids)
      : { data: [] as any[] };
    const by = new Map<string, any[]>();
    for (const l of (lines ?? []) as any[]) by.set(l.project_id, [...(by.get(l.project_id) ?? []), l]);
    const agg = new Map<string, (typeof results)[number]>();
    for (const p of (projs ?? []) as any[]) {
      const pr = custToProspect.get(p.customer_id);
      if (!pr) continue;
      const r = agg.get(pr.id) ?? { prospect: pr, quotes: 0, won: 0, wonValue: 0, quotedValue: 0, firstWon: null, visits: 0 };
      const value = quoteTotals(p, countedLines(by.get(p.id) ?? [], p.option_accepted)).ex;
      r.quotes += 1;
      r.quotedValue += value;
      if (p.outcome === "Accepted" || p.outcome === "Complete") {
        r.won += 1;
        r.wonValue += value;
        const d = String(p.accepted_at || p.entry_date).slice(0, 10);
        if (!r.firstWon || d < r.firstWon) r.firstWon = d;
      }
      agg.set(pr.id, r);
    }
    const { data: pv } = await supabase.from("sales_visits").select("prospect_id").eq("status", "Done").in("prospect_id", [...agg.keys()]);
    for (const v of (pv ?? []) as any[]) {
      const r = agg.get(v.prospect_id);
      if (r) r.visits += 1;
    }
    results = [...agg.values()].sort((a, b) => b.wonValue - a.wonValue);
  }
  const wonTotal = results.reduce((s, r) => s + r.wonValue, 0);
  const quotedTotal = results.reduce((s, r) => s + r.quotedValue, 0);
  const quotesTotal = results.reduce((s, r) => s + r.quotes, 0);
  const wonCount = results.reduce((s, r) => s + r.won, 0);

  // Funnel and gaps
  const stageCount = (s: string) => prospects.filter((p) => !p.archived && p.stage === s).length;
  const maxStage = Math.max(1, ...PROSPECT_STAGES.map(stageCount));
  const lastDone = new Map<string, string>();
  for (const v of (firstVisits ?? []) as any[]) lastDone.set(v.prospect_id, v.visit_date);
  const staleA = prospects.filter((p) => !p.archived && p.rating === "A" && !["Lost", "Dormant"].includes(p.stage) && (!lastDone.get(p.id) || lastDone.get(p.id)! < addDays(ctx.today, -60)));
  const km = done.reduce((s, v) => s + (Number(v.km) || 0), 0);
  const maxBar = Math.max(60, ...weekRows.map((w) => Math.max(w.pct, w.plannedPct)));

  return (
    <div>
      {header}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Avg time off site" value={`${avgPct}%`} sub={`Target ${weekRows[0]?.target ?? 45}% · hit ${hit} of ${past.length} weeks`} tone={avgPct >= (weekRows[0]?.target ?? 45) ? "good" : "warn"} />
        <Stat label="Visits done" value={done.length} sub={`${Math.round((done.length / Math.max(1, past.length || 1)) * 10) / 10} a week · ${missed} missed`} />
        <Stat label="New builders met" value={newMet} sub={`in the last ${weeks} weeks`} />
        <Stat label="Quoted to his builders" value={kmoney(quotedTotal)} sub={`${quotesTotal} quotes · ${pctOf(wonCount, quotesTotal)}% won`} />
        <Stat label="Won from new builders" value={kmoney(wonTotal)} sub={`${results.filter((r) => r.won > 0).length} builders won (ex GST)`} tone={wonTotal > 0 ? "good" : undefined} />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section className={ui.card + " lg:col-span-2"}>
          <div className="flex flex-wrap justify-between gap-2">
            <h2 className="font-bold">Time off site by week</h2>
            <span className="text-xs text-[var(--muted)]">Dashed line = target · outline = planned · this week so far</span>
          </div>
          <div className="relative mt-4 h-48">
            <div className="absolute left-0 right-0 border-t-2 border-dashed border-[var(--text)]" style={{ bottom: `${(45 / maxBar) * 100}%` }} />
            <div className="flex h-full items-end gap-1.5">
              {weekRows.map((w) => (
                <div key={w.wk} className="relative flex h-full flex-1 flex-col items-center justify-end" title={`${dayLabel(w.wk)}: ${w.pct}% (planned ${w.plannedPct}%), ${w.visits} visits`}>
                  <div className="absolute bottom-5 w-full rounded-t border-2 border-dashed border-[var(--bb-good)] opacity-60" style={{ height: `calc(${(w.plannedPct / maxBar) * 100}% - 20px)` }} />
                  <div className={`relative w-full rounded-t ${w.pct >= w.target ? "bg-[var(--bb-good)]" : "bg-[#e0911a]"}`} style={{ height: `calc(${(w.pct / maxBar) * 100}% - 20px)` }} />
                  <div className="mt-1 h-4 whitespace-nowrap text-[10px] text-[var(--muted)]">{w.wk.slice(8, 10) + "/" + w.wk.slice(5, 7)}</div>
                </div>
              ))}
            </div>
          </div>
        </section>
        <section className={ui.card}>
          <h2 className="mb-2 font-bold">Builder funnel</h2>
          {PROSPECT_STAGES.map((s) => (
            <div key={s} className="my-1.5 flex items-center gap-2 text-sm">
              <span className="w-24 flex-none">{s}</span>
              <div className="h-4 flex-1 rounded bg-[var(--bb-grid)]">
                <div className="h-4 rounded" style={{ width: `${(stageCount(s) / maxStage) * 100}%`, background: STAGE_COLOR[s] }} />
              </div>
              <span className="w-8 text-right">{stageCount(s)}</span>
            </div>
          ))}
          <p className="mt-2 text-xs text-[var(--muted)]">{staffName(staff, repId)}&apos;s prospects (owner) right now.</p>
        </section>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section className={ui.card + " lg:col-span-2"}>
          <h2 className="mb-2 font-bold">Results from builders {staffName(staff, repId)} brought in</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="border-b border-[var(--border)]">
                <tr>
                  <th className={ui.th}>Builder</th>
                  <th className={ui.th}>First won</th>
                  <th className={ui.th + " text-right"}>Visits</th>
                  <th className={ui.th + " text-right"}>Quotes</th>
                  <th className={ui.th + " text-right"}>Won</th>
                  <th className={ui.th + " text-right"}>Won value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {results.map((r) => (
                  <tr key={r.prospect.id}>
                    <td className={ui.td}>
                      <Link className="text-accent hover:underline" href={`/dashboard/field-sales/prospects/${r.prospect.id}`}>
                        {r.prospect.name}
                      </Link>
                    </td>
                    <td className={ui.td}>{r.firstWon ? r.firstWon.split("-").reverse().join("/") : "—"}</td>
                    <td className={ui.td + " text-right"}>{r.visits}</td>
                    <td className={ui.td + " text-right"}>{r.quotes}</td>
                    <td className={ui.td + " text-right"}>{r.won}</td>
                    <td className={ui.td + " text-right"}>{money(r.wonValue)}</td>
                  </tr>
                ))}
                {results.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-[var(--muted)]">
                      No converted builders yet. Use Convert to customer on a prospect when they become a customer.
                    </td>
                  </tr>
                )}
              </tbody>
              {results.length > 0 && (
                <tfoot className="border-t border-[var(--border)] font-semibold">
                  <tr>
                    <td className={ui.td}>Total</td>
                    <td className={ui.td}></td>
                    <td className={ui.td + " text-right"}>{results.reduce((s, r) => s + r.visits, 0)}</td>
                    <td className={ui.td + " text-right"}>{quotesTotal}</td>
                    <td className={ui.td + " text-right"}>{wonCount}</td>
                    <td className={ui.td + " text-right"}>{money(wonTotal)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          <p className="mt-2 text-xs text-[var(--muted)]">All-time quotes for builders this rep owns that have been converted to customers. Values ex GST.</p>
        </section>
        <section className={ui.card}>
          <h2 className="mb-2 font-bold">Gaps to fix</h2>
          <ul className="divide-y divide-[var(--border)] text-sm">
            <li className="py-2">
              <b className={staleA.length ? "text-[var(--bb-bad)]" : ""}>{staleA.length}</b> A-rated builders not visited in 60+ days
              {staleA.slice(0, 4).map((p) => (
                <div key={p.id} className="text-xs">
                  <Link className="text-accent hover:underline" href={`/dashboard/field-sales/prospects/${p.id}`}>
                    {p.name}
                  </Link>
                </div>
              ))}
            </li>
            <li className="py-2">
              <b className={missed ? "text-[var(--bb-warn)]" : ""}>{missed}</b> missed visits{missedNoReason ? ` (${missedNoReason} without a reason)` : ""}
            </li>
            <li className="py-2">
              <b>{prospects.filter((p) => !p.archived && p.stage === "Target").length}</b> targets not contacted yet
            </li>
            <li className="py-2">
              <b>{Math.round(km).toLocaleString("en-AU")} km</b> planned from the map
              {done.length ? ` · ${money((km * COST_PER_KM) / done.length)} a visit at ${Math.round(COST_PER_KM * 100)}c/km` : ""}
            </li>
          </ul>
        </section>
      </div>
    </div>
  );
}
