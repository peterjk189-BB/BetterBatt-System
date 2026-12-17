"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import VisitForm, { type ProspectOption } from "../VisitForm";

/** "+ Add a stop" on the phone screen, for an unplanned visit. */
export default function AddTodayStop({ repId, userId, day, prospects }: { repId: string; userId: string; day: string; prospects: ProspectOption[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const now = new Date();
  const time = `${String(now.getHours()).padStart(2, "0")}:${String(Math.floor(now.getMinutes() / 15) * 15).padStart(2, "0")}`;
  return (
    <>
      <button className="rounded-xl border border-dashed border-[var(--border)] py-3 text-sm font-medium text-[var(--muted)]" onClick={() => setOpen(true)}>
        + Add a stop
      </button>
      {open && (
        <VisitForm
          repId={repId}
          userId={userId}
          days={[day]}
          prospects={prospects}
          defaults={{ visit_date: day, start_time: time, travel_min: 20 }}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            router.refresh();
          }}
        />
      )}
    </>
  );
}
