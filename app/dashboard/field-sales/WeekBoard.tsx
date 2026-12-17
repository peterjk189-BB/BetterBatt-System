"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { dayLabel, fmtHours, hhmm, offSiteMinutes, onSiteMinutes, ui, visitPlace, visitTitle, weekDays, type Visit } from "@/lib/fieldSales";
import { StatusPill } from "./Shared";
import VisitForm, { MissedDialog, type ProspectOption } from "./VisitForm";

/** Monday–Friday columns of stops. In "plan" mode stops open for editing; in "week" mode they show what happened. */
export default function WeekBoard({
  week,
  visits,
  repId,
  userId,
  prospects,
  mode,
  locked,
}: {
  week: string;
  visits: Visit[];
  repId: string;
  userId: string;
  prospects: ProspectOption[];
  mode: "plan" | "week";
  locked?: boolean;
}) {
  const router = useRouter();
  const days = weekDays(week);
  const [editing, setEditing] = useState<Visit | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [missing, setMissing] = useState<Visit | null>(null);
  const done = () => {
    setEditing(null);
    setAdding(null);
    setMissing(null);
    router.refresh();
  };

  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {days.map((day) => {
          const list = visits.filter((v) => v.visit_date === day).sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)));
          const mins = list.reduce((s, v) => s + offSiteMinutes(v, mode === "plan" ? "planned" : v.status === "Planned" ? "planned" : "actual"), 0);
          return (
            <div key={day} className="flex min-w-0 flex-col gap-2">
              <div className="text-sm font-semibold">
                {dayLabel(day)} <span className="font-normal text-[var(--muted)]">· {list.length ? fmtHours(mins) + " off site" : "office"}</span>
              </div>
              {list.map((v) => (
                <div key={v.id} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs text-[var(--muted)]">
                      {hhmm(v.start_time)} · {v.visit_type}
                    </span>
                  </div>
                  <div className="font-semibold">
                    {v.prospect_id ? (
                      <Link className="hover:underline" href={`/dashboard/field-sales/prospects/${v.prospect_id}`}>
                        {visitTitle(v)}
                      </Link>
                    ) : (
                      visitTitle(v)
                    )}
                  </div>
                  {visitPlace(v) && <div className="text-xs text-[var(--muted)]">{visitPlace(v)}</div>}
                  {v.meeting_with && <div className="text-xs text-[var(--muted)]">With {v.meeting_with}</div>}
                  {mode === "week" && v.status === "Done" && (
                    <div className="mt-1 text-xs text-[var(--muted)]">
                      {fmtHours(onSiteMinutes(v))} on site{v.outcome ? ` · ${v.outcome}` : ""}
                    </div>
                  )}
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <StatusPill status={v.status} extra={v.status === "Missed" ? v.missed_reason ?? undefined : undefined} />
                    {mode === "plan" && !locked && (
                      <button className="text-xs text-accent hover:underline" onClick={() => setEditing(v)}>
                        Edit
                      </button>
                    )}
                    {mode === "week" && v.status === "Planned" && (
                      <>
                        <Link className="text-xs text-accent hover:underline" href={`/dashboard/field-sales/visit/${v.id}`}>
                          Record visit
                        </Link>
                        <button className="text-xs text-[var(--muted)] hover:underline" onClick={() => setMissing(v)}>
                          Missed
                        </button>
                        <button className="text-xs text-[var(--muted)] hover:underline" onClick={() => setEditing(v)}>
                          Edit
                        </button>
                      </>
                    )}
                    {mode === "week" && v.status !== "Planned" && (
                      <Link className="text-xs text-accent hover:underline" href={`/dashboard/field-sales/visit/${v.id}`}>
                        Open
                      </Link>
                    )}
                  </div>
                </div>
              ))}
              {!locked && (
                <button className="rounded-lg border border-dashed border-[var(--border)] px-2 py-2 text-xs text-[var(--muted)] hover:border-accent hover:text-accent" onClick={() => setAdding(day)}>
                  + Add stop
                </button>
              )}
            </div>
          );
        })}
      </div>
      {(editing || adding) && (
        <VisitForm
          repId={repId}
          userId={userId}
          days={days}
          prospects={prospects}
          visit={editing}
          defaults={adding ? { visit_date: adding } : undefined}
          onClose={() => {
            setEditing(null);
            setAdding(null);
          }}
          onSaved={done}
        />
      )}
      {missing && <MissedDialog visit={missing} onClose={() => setMissing(null)} onSaved={done} />}
      <p className={`mt-2 text-xs text-[var(--muted)] ${ui.td} px-0`}>Off-site time = time at each stop plus travel to it. Done stops use the checked-in time when there is one.</p>
    </>
  );
}
