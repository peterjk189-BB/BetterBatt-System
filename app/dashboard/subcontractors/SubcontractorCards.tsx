"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { subCompliance, type ComplianceState, type ComplianceSub, type ComplianceTone } from "@/lib/subCompliance";

export type CardSub = ComplianceSub & {
  id: string;
  name: string;
  company_name: string | null;
  trading_name?: string | null;
  phone: string | null;
  abn: string | null;
  work_types?: string[] | null;
};

const BANNER: Record<ComplianceState, string> = {
  ready: "bg-green-100 text-green-800",
  attention: "bg-[#fff4d6] text-[#7a5a0f]",
  stop: "bg-[#fde8e8] text-[#b91c1c]",
  inactive: "bg-gray-200 text-gray-700",
};

const VALUE: Record<ComplianceTone, string> = {
  ok: "font-semibold text-green-800",
  soon: "font-bold text-[#7a5a0f]",
  bad: "font-bold text-[#b91c1c]",
  none: "text-[var(--muted)]",
};

type Filter = "all" | "ready" | "attention" | "stop";

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
}

export default function SubcontractorCards({
  subs,
  avatarUrls,
  docsBySub,
  crewBySub,
  concernsBySub = {},
}: {
  subs: CardSub[];
  avatarUrls: Record<string, string>;
  docsBySub: Record<string, string[]>;
  crewBySub: Record<string, { whitecard_number: string | null }[]>;
  concernsBySub?: Record<string, { count: number; serious: boolean }>;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");

  const rows = useMemo(
    () =>
      subs.map((s) => ({
        s,
        c: subCompliance(s, new Set(docsBySub[s.id] ?? []), crewBySub[s.id] ?? []),
        crew: (crewBySub[s.id] ?? []).length,
      })),
    [subs, docsBySub, crewBySub]
  );

  const count = (f: Filter) => (f === "all" ? rows.length : rows.filter((r) => r.c.state === f).length);
  const needle = q.trim().toLowerCase();
  const shown = rows.filter(
    (r) =>
      (filter === "all" || r.c.state === filter) &&
      (!needle || [r.s.name, r.s.company_name, r.s.trading_name, r.s.abn, r.s.phone].some((v) => (v || "").toLowerCase().includes(needle)))
  );

  const pills: [Filter, string][] = [
    ["all", "All"],
    ["ready", "Ready to book"],
    ["attention", "Needs attention"],
    ["stop", "Do not book"],
  ];

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-2">
        {pills.map(([f, t]) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={`rounded-full border px-3.5 py-1.5 text-sm ${filter === f ? "border-[#1f2328] bg-[#1f2328] font-semibold text-white" : "border-[var(--border)] bg-white"}`}
          >
            {t} · {count(f)}
          </button>
        ))}
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search name, company, ABN"
          aria-label="Search subcontractors"
          className="ml-auto w-full rounded-lg border border-[var(--border)] bg-white px-3 py-2 text-sm sm:w-64"
        />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {shown.map(({ s, c, crew }) => (
          <Link
            key={s.id}
            href={`/dashboard/subcontractors/${s.id}`}
            className="flex flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-white transition hover:shadow-md"
          >
            <div className={`px-4 py-1.5 text-xs font-bold tracking-wide ${BANNER[c.state]}`}>{c.banner}</div>
            <div className="flex flex-1 flex-col gap-3 p-4">
              <div className="flex items-center gap-3">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#dbe7fd] text-base font-bold text-[#1d4ed8]">
                  {avatarUrls[s.id] ? <img src={avatarUrls[s.id]} alt="" className="h-full w-full object-cover" /> : initials(s.name)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold">{s.name}</p>
                  <p className="truncate text-xs text-[var(--muted)]">
                    {s.company_name || s.trading_name || "—"}
                    {crew ? ` · ${crew} installer${crew === 1 ? "" : "s"}` : ""}
                  </p>
                </div>
                <span className="text-xs font-semibold text-accent">Open</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {c.checks.map((k) => (
                  <div key={k.key} className={`rounded-lg bg-[#f7f6f3] px-2.5 py-2 ${k.key === "pl" ? "col-span-2" : ""}`}>
                    <p className="text-[11px] font-semibold text-[var(--muted)]">{k.label}</p>
                    <p className={`truncate text-[13px] ${VALUE[k.tone]}`}>{k.value}</p>
                  </div>
                ))}
              </div>
              {!!concernsBySub[s.id]?.count && (
                <p className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${concernsBySub[s.id].serious ? "bg-[#b91c1c] text-white" : "bg-[#fde8e8] text-[#b91c1c]"}`}>
                  ⚠ {concernsBySub[s.id].count} open {concernsBySub[s.id].serious ? "serious " : ""}concern{concernsBySub[s.id].count === 1 ? "" : "s"} - see Performance
                </p>
              )}
              {!!s.work_types?.length && (
                <div className="flex flex-wrap gap-1.5">
                  {s.work_types.map((w) => (
                    <span key={w} className="rounded-full border border-[var(--border)] px-2 py-0.5 text-xs">
                      {w}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </Link>
        ))}
        {shown.length === 0 && <p className="col-span-full py-8 text-center text-sm text-[var(--muted)]">No subcontractors found.</p>}
      </div>
    </div>
  );
}
