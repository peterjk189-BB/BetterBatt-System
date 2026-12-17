"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ui } from "@/lib/fieldSales";

/** Period picker and Print for the Field Sales report. */
export default function ReportTools({ weeks }: { weeks: number }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  return (
    <div className="flex gap-2">
      <select
        className={ui.input + " w-auto"}
        value={String(weeks)}
        aria-label="Period"
        onChange={(e) => {
          const q = new URLSearchParams(sp.toString());
          q.set("weeks", e.target.value);
          router.push(`${pathname}?${q.toString()}`);
        }}
      >
        {[4, 8, 12, 26, 52].map((n) => (
          <option key={n} value={n}>
            Last {n} weeks
          </option>
        ))}
      </select>
      <button className={ui.btn} onClick={() => window.print()}>
        Print / PDF
      </button>
    </div>
  );
}
