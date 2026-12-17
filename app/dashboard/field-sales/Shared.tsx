"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { STAGE_STYLE, VISIT_STATUS_STYLE, addDays, dayLabel, ui, type StaffUser } from "@/lib/fieldSales";

const TABS = [
  { href: "/dashboard/field-sales", label: "This week" },
  { href: "/dashboard/field-sales/plan", label: "Plan a week" },
  { href: "/dashboard/field-sales/prospects", label: "Prospects" },
  { href: "/dashboard/field-sales/map", label: "Map" },
  { href: "/dashboard/field-sales/reports", label: "Reports" },
  { href: "/dashboard/field-sales/today", label: "Phone: today" },
];

/** Page heading, sub-tabs and (optionally) the rep picker, shared by the Field Sales pages. */
export function FieldHeader({
  title,
  subtitle,
  staff,
  repId,
  week,
  showRep = true,
  showWeek = false,
  actions,
}: {
  title: string;
  subtitle?: string;
  staff: StaffUser[];
  repId: string;
  week?: string;
  showRep?: boolean;
  showWeek?: boolean;
  actions?: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const qs = (rep: string, wk?: string) => `?rep=${rep}${wk ? `&week=${wk}` : ""}`;
  const go = (rep: string, wk?: string) => router.push(pathname + qs(rep, wk));
  return (
    <div className="print:hidden">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-[var(--muted)]">{subtitle}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {showRep && (
            <label className="flex items-center gap-2 text-sm text-[var(--muted)]">
              Rep
              <select className={ui.input + " w-auto"} value={repId} onChange={(e) => go(e.target.value, week)}>
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name || "Unnamed user"}
                  </option>
                ))}
              </select>
            </label>
          )}
          {showWeek && week && (
            <div className="flex items-center gap-1">
              <button className={ui.btn} onClick={() => go(repId, addDays(week, -7))} aria-label="Previous week">
                ‹
              </button>
              <span className="px-2 text-sm font-medium">Week of {dayLabel(week)}</span>
              <button className={ui.btn} onClick={() => go(repId, addDays(week, 7))} aria-label="Next week">
                ›
              </button>
            </div>
          )}
          {actions}
        </div>
      </div>
      <nav className="mb-5 mt-4 flex flex-wrap gap-1 border-b border-[var(--border)]">
        {TABS.map((t) => {
          const on = t.href === "/dashboard/field-sales" ? pathname === t.href : pathname.startsWith(t.href);
          return (
            <Link
              key={t.href}
              href={t.href + `?rep=${repId}`}
              className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${on ? "border-accent text-accent" : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"}`}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export function SetupNote({ error }: { error: string | null }) {
  return (
    <div className="mt-6 rounded-lg bg-[#fff4d6] px-4 py-3 text-sm text-[#7a5a0f]">
      Field Sales isn&apos;t set up in the database yet. In Supabase, open the SQL Editor, run <b>0130_field_sales.sql</b>, then reload this page.
      {error && <div className="mt-1 text-xs opacity-80">({error})</div>}
    </div>
  );
}

/** Progress bar with a marker at the target. */
export function TargetBar({ pct, target, tall }: { pct: number; target: number; tall?: boolean }) {
  const good = pct >= target;
  return (
    <div className={`relative ${tall ? "h-3" : "h-2"} rounded-full bg-[var(--bb-grid)]`}>
      <div className={`h-full rounded-full ${good ? "bg-[var(--bb-good)]" : "bg-[#e0911a]"}`} style={{ width: `${Math.min(100, pct)}%` }} />
      <div className="absolute -top-1 h-[calc(100%+8px)] w-0.5 bg-[var(--text)]" style={{ left: `${target}%` }} title={`Target ${target}%`} />
    </div>
  );
}

export function StagePill({ stage }: { stage: string }) {
  return <span className={`${ui.pill} ${STAGE_STYLE[stage] ?? STAGE_STYLE.Target}`}>{stage}</span>;
}

export function StatusPill({ status, extra }: { status: string; extra?: string }) {
  return (
    <span className={`${ui.pill} ${VISIT_STATUS_STYLE[status] ?? ""}`}>
      {status}
      {extra ? ` · ${extra}` : ""}
    </span>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "good" | "warn" | "bad" }) {
  const c = tone === "good" ? "text-[var(--bb-good)]" : tone === "warn" ? "text-[var(--bb-warn)]" : tone === "bad" ? "text-[var(--bb-bad)]" : "";
  return (
    <div className={ui.card}>
      <div className="text-xs text-[var(--muted)]">{label}</div>
      <div className={`mt-1 text-2xl font-bold ${c}`}>{value}</div>
      {sub && <div className="mt-1 text-xs text-[var(--muted)]">{sub}</div>}
    </div>
  );
}
