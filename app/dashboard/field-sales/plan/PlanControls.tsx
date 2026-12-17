"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { DEFAULT_HOURS_PER_DAY, DEFAULT_TARGET_PCT, addDays, fmtHours, offSiteMinutes, pctOf, ui, weekTargetMinutes, type Visit, type WeekPlan } from "@/lib/fieldSales";
import { TargetBar } from "../Shared";

/** Target summary, holidays, Submit / Approve / Send back for one week's plan. */
export default function PlanControls({
  plan,
  visits,
  repId,
  userId,
  week,
  canReview,
  reviewerName,
}: {
  plan: WeekPlan | null;
  visits: Visit[];
  repId: string;
  userId: string;
  week: string;
  canReview: boolean;
  reviewerName: string | null;
}) {
  const router = useRouter();
  const supabase = createClient();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const { workMin, targetMin, pct } = weekTargetMinutes(plan);
  const plannedMin = visits.reduce((s, v) => s + offSiteMinutes(v, "planned"), 0);
  const plannedPct = pctOf(plannedMin, workMin);
  const newBuilders = new Set(visits.filter((v) => !v.prospect_id || v.sales_prospects?.stage === "Target").map((v) => v.prospect_id || v.id)).size;
  const status = plan?.status ?? "Draft";

  async function upsert(fields: Partial<WeekPlan>) {
    setBusy(true);
    const base = { rep_id: repId, week_start: week, work_days: plan?.work_days ?? 5, hours_per_day: plan?.hours_per_day ?? DEFAULT_HOURS_PER_DAY, target_pct: plan?.target_pct ?? DEFAULT_TARGET_PCT };
    const { error } = await supabase.from("sales_week_plans").upsert({ ...base, ...fields }, { onConflict: "rep_id,week_start" });
    setBusy(false);
    if (error) return alert(error.message);
    router.refresh();
  }

  async function copyLastWeek() {
    const from = addDays(week, -7);
    const { data, error } = await supabase.from("sales_visits").select("*").eq("rep_id", repId).gte("visit_date", from).lte("visit_date", addDays(from, 6));
    if (error) return alert(error.message);
    const rows = ((data ?? []) as Visit[]).filter((v) => v.status !== "Cancelled");
    if (!rows.length) return alert("Nothing planned last week to copy.");
    if (!confirm(`Copy ${rows.length} stops from last week into this week as planned stops?`)) return;
    setBusy(true);
    const { error: insErr } = await supabase.from("sales_visits").insert(
      rows.map((v) => ({
        rep_id: repId,
        visit_date: addDays(v.visit_date, 7),
        start_time: v.start_time,
        duration_min: v.duration_min,
        travel_min: v.travel_min,
        prospect_id: v.prospect_id,
        site_id: v.site_id,
        place_label: v.place_label,
        address: v.address,
        suburb: v.suburb,
        visit_type: v.visit_type,
        meeting_with: v.meeting_with,
        purpose: v.purpose,
        created_by: userId,
      }))
    );
    setBusy(false);
    if (insErr) return alert(insErr.message);
    router.refresh();
  }

  const statusCls =
    status === "Approved"
      ? "bg-[#e6f4ea] text-[#1f6b35] border-[#b7dfc2]"
      : status === "Submitted"
        ? "bg-[#e8f0fe] text-[#1e4fbf] border-[#bcd0fb]"
        : status === "Returned"
          ? "bg-[#fde2e1] text-[#b3261e] border-[#f5b5b5]"
          : "bg-[#fff4d6] text-[#7a5a0f] border-[#f3d48a]";

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <section className={ui.card + " lg:col-span-2"}>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-[240px] flex-1">
            <div className="text-xs text-[var(--muted)]">Planned time off site</div>
            <div className="flex items-baseline gap-2">
              <span className={`text-3xl font-bold ${plannedPct >= pct ? "text-[var(--bb-good)]" : "text-[var(--bb-warn)]"}`}>{plannedPct}%</span>
              <span className="text-sm text-[var(--muted)]">
                {fmtHours(plannedMin)} of {fmtHours(targetMin)} target ({pct}%)
              </span>
            </div>
            <div className="mt-2">
              <TargetBar pct={plannedPct} target={pct} tall />
            </div>
          </div>
          <div className="flex gap-5 text-sm">
            <div>
              <div className="text-xs text-[var(--muted)]">Stops</div>
              <div className="text-xl font-bold">{visits.length}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--muted)]">New builders</div>
              <div className="text-xl font-bold">{newBuilders}</div>
            </div>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2">
            Working days this week
            <select className={ui.input + " w-auto"} value={String(plan?.work_days ?? 5)} disabled={busy} onChange={(e) => upsert({ work_days: Number(e.target.value) })}>
              {[5, 4.5, 4, 3.5, 3, 2.5, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <span className="text-xs text-[var(--muted)]">
            Lower it for public holidays or leave: target = days × {plan?.hours_per_day ?? DEFAULT_HOURS_PER_DAY} h × {pct}%.
          </span>
        </div>
      </section>
      <section className={ui.card}>
        <div className="flex items-center gap-2">
          <span className={`${ui.pill} ${statusCls}`}>{status}</span>
          {plan?.submitted_at && <span className="text-xs text-[var(--muted)]">submitted {new Date(plan.submitted_at).toLocaleString("en-AU", { dateStyle: "short", timeStyle: "short" })}</span>}
        </div>
        {plan?.review_note && (
          <p className="mt-2 rounded-lg bg-[var(--bg)] px-3 py-2 text-sm">
            <b>{reviewerName || "Reviewer"}:</b> {plan.review_note}
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {(status === "Draft" || status === "Returned") && (
            <>
              <button className={ui.btn} disabled={busy} onClick={copyLastWeek}>
                Copy last week
              </button>
              <Link className={ui.btn} href={`/dashboard/field-sales/map?rep=${repId}`}>
                Add stops from map
              </Link>
              <button className={ui.btnPrimary} disabled={busy || visits.length === 0} onClick={() => upsert({ status: "Submitted", submitted_at: new Date().toISOString() })}>
                Submit plan for review
              </button>
            </>
          )}
          {status === "Submitted" && canReview && (
            <>
              <input className={ui.input} placeholder="Note to the rep (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
              <button className={ui.btn} disabled={busy} onClick={() => upsert({ status: "Returned", reviewed_by: userId, reviewed_at: new Date().toISOString(), review_note: note || null })}>
                Send back
              </button>
              <button className={ui.btnPrimary} disabled={busy} onClick={() => upsert({ status: "Approved", reviewed_by: userId, reviewed_at: new Date().toISOString(), review_note: note || null })}>
                Approve plan
              </button>
            </>
          )}
          {(status === "Submitted" || status === "Approved") && (
            <button className={ui.btn} disabled={busy} onClick={() => upsert({ status: "Draft" })}>
              Re-open to change
            </button>
          )}
        </div>
        {status === "Submitted" && !canReview && <p className="mt-2 text-xs text-[var(--muted)]">Waiting for review by the office.</p>}
      </section>
    </div>
  );
}
