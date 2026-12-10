"use client";

import { useState } from "react";
import { addBusinessDaysISO, fmtDay, todayISO } from "@/lib/crm";
import { FOLLOW_UP_BUSINESS_DAYS, defaultFollowUpDate, type FollowUpChoice } from "@/lib/crmActions";

/**
 * Asked when an enquiry moves to "Quote sent": when to ring them back. Defaults to 5 working days,
 * but the office often already knows (e.g. "call me after the 20th"), so the date can be changed.
 */
export default function FollowUpDialog({ name, onConfirm, onCancel }: { name: string; onConfirm: (c: FollowUpChoice) => void; onCancel: () => void }) {
  const today = todayISO();
  const [date, setDate] = useState(defaultFollowUpDate(today));
  const [note, setNote] = useState("");
  const quick: [string, string][] = [
    ["2 days", addBusinessDaysISO(today, 2)],
    ["5 days", addBusinessDaysISO(today, FOLLOW_UP_BUSINESS_DAYS)],
    ["2 weeks", addBusinessDaysISO(today, 10)],
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-sm rounded-xl bg-[var(--surface)] p-5 shadow-xl">
        <h3 className="font-semibold">Follow up {name}</h3>
        <p className="mt-1 text-xs text-[var(--muted)]">Quote sent. When should we ring them? Defaults to {FOLLOW_UP_BUSINESS_DAYS} working days.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {quick.map(([label, d]) => (
            <button
              key={label}
              onClick={() => setDate(d)}
              className={`rounded-lg border px-3 py-1.5 text-sm ${date === d ? "border-[#201f1c] bg-[#201f1c] text-white" : "border-[var(--border)]"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="mt-3 flex flex-col gap-1 text-sm">
          Follow-up date
          <input type="date" min={today} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="rounded-lg border border-[var(--border)] px-3 py-2" />
          <span className="text-xs text-[var(--muted)]">{fmtDay(date)}</span>
        </label>
        <label className="mt-3 flex flex-col gap-1 text-sm">
          Note <span className="text-xs text-[var(--muted)]">(optional, e.g. &ldquo;ring after the slab is poured&rdquo;)</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} className="rounded-lg border border-[var(--border)] px-3 py-2" />
        </label>
        <div className="mt-4 flex items-center justify-between gap-2">
          <button onClick={() => onConfirm(null)} className="text-sm text-[var(--muted)] underline">
            No follow-up
          </button>
          <div className="flex gap-2">
            <button onClick={onCancel} className="px-3 py-2 text-sm text-[var(--muted)]">
              Cancel
            </button>
            <button onClick={() => onConfirm({ date, note })} className="rounded-lg bg-[#201f1c] px-4 py-2 text-sm font-semibold text-white">
              Set follow-up
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
