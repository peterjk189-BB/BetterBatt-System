"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import Papa from "papaparse";
import { BUILDER_TYPES, BUILD_AREAS, PROSPECT_STAGES, addDays, dmy, estValue, money, staffName, ui, type Prospect, type StaffUser } from "@/lib/fieldSales";
import { StagePill } from "../Shared";

export default function ProspectList({ prospects, lastVisit, staff, today }: { prospects: Prospect[]; lastVisit: Record<string, string>; staff: StaffUser[]; today: string }) {
  const [q, setQ] = useState("");
  const [stage, setStage] = useState("open");
  const [type, setType] = useState("");
  const [area, setArea] = useState("");
  const [rating, setRating] = useState("");
  const [stale, setStale] = useState(false);
  const [owner, setOwner] = useState("");
  const [sort, setSort] = useState<"name" | "value" | "next" | "last">("value");

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const p of prospects) c[p.stage] = (c[p.stage] ?? 0) + 1;
    return c;
  }, [prospects]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const cutoff = addDays(today, -60);
    return prospects
      .filter((p) => (stage === "open" ? !["Lost", "Dormant", "Active account"].includes(p.stage) : !stage || p.stage === stage))
      .filter((p) => !type || p.builder_type === type)
      .filter((p) => !area || p.build_areas.includes(area))
      .filter((p) => !rating || p.rating === rating)
      .filter((p) => !owner || p.owner_id === owner)
      .filter((p) => !stale || !lastVisit[p.id] || lastVisit[p.id] < cutoff)
      .filter((p) => !s || [p.name, p.office_suburb, p.current_supplier, p.notes].some((x) => (x || "").toLowerCase().includes(s)))
      .sort((a, b) => {
        if (sort === "value") return (estValue(b) ?? -1) - (estValue(a) ?? -1);
        if (sort === "next") return String(a.next_action_date || "9999").localeCompare(String(b.next_action_date || "9999"));
        if (sort === "last") return String(lastVisit[a.id] || "").localeCompare(String(lastVisit[b.id] || ""));
        return a.name.localeCompare(b.name);
      });
  }, [prospects, q, stage, type, area, rating, owner, stale, sort, lastVisit, today]);

  const pipeline = shown.reduce((s, p) => s + (estValue(p) ?? 0), 0);

  function exportCsv() {
    const csv = Papa.unparse(
      shown.map((p) => ({
        Builder: p.name,
        Stage: p.stage,
        Rating: p.rating || "",
        Type: p.builder_type || "",
        "Builds/yr": p.builds_per_year ?? "",
        "Builds in": p.build_areas.join("; "),
        "Est. value/yr": estValue(p) ?? "",
        "Uses now": p.current_supplier || "",
        "Last visit": lastVisit[p.id] || "",
        "Next action": p.next_action || "",
        "Next action date": p.next_action_date || "",
        Owner: staffName(staff, p.owner_id),
      }))
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `prospects-${today}.csv`;
    a.click();
  }

  return (
    <div>
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        {PROSPECT_STAGES.map((s) => (
          <button key={s} onClick={() => setStage(stage === s ? "open" : s)} className={`rounded-lg border p-2.5 text-left ${stage === s ? "border-accent bg-[var(--surface)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
            <div className="text-xs text-[var(--muted)]">{s}</div>
            <div className="text-xl font-bold">{counts[s] ?? 0}</div>
          </button>
        ))}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input className={ui.input + " max-w-xs"} placeholder="Search builder, suburb or notes" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className={ui.input + " w-auto"} value={stage} onChange={(e) => setStage(e.target.value)} aria-label="Stage">
          <option value="open">Open (not won, lost or dormant)</option>
          <option value="">All stages</option>
          {PROSPECT_STAGES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select className={ui.input + " w-auto"} value={type} onChange={(e) => setType(e.target.value)} aria-label="Builder type">
          <option value="">All types</option>
          {BUILDER_TYPES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select className={ui.input + " w-auto"} value={area} onChange={(e) => setArea(e.target.value)} aria-label="Area">
          <option value="">All areas</option>
          {BUILD_AREAS.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select className={ui.input + " w-auto"} value={rating} onChange={(e) => setRating(e.target.value)} aria-label="Rating">
          <option value="">Any rating</option>
          <option>A</option>
          <option>B</option>
          <option>C</option>
        </select>
        <select className={ui.input + " w-auto"} value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Owner">
          <option value="">Any owner</option>
          {staff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.full_name || "Unnamed user"}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" checked={stale} onChange={(e) => setStale(e.target.checked)} /> Not visited 60+ days
        </label>
        <select className={ui.input + " w-auto"} value={sort} onChange={(e) => setSort(e.target.value as any)} aria-label="Sort">
          <option value="value">Sort: est. value</option>
          <option value="name">Sort: name</option>
          <option value="next">Sort: next action</option>
          <option value="last">Sort: longest since visit</option>
        </select>
        <button className={ui.btn} onClick={exportCsv}>
          Export CSV
        </button>
      </div>
      <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="border-b border-[var(--border)] bg-[var(--bg)]">
            <tr>
              <th className={ui.th}>Builder</th>
              <th className={ui.th}>Type</th>
              <th className={ui.th}>Builds/yr</th>
              <th className={ui.th}>Builds in</th>
              <th className={ui.th}>Stage</th>
              <th className={ui.th}>Rating</th>
              <th className={ui.th + " text-right"}>Est. value/yr</th>
              <th className={ui.th}>Last visit</th>
              <th className={ui.th}>Next action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {shown.map((p) => (
              <tr key={p.id} className="hover:bg-[var(--bg)]">
                <td className={ui.td}>
                  <Link className="font-semibold text-accent hover:underline" href={`/dashboard/field-sales/prospects/${p.id}`}>
                    {p.name}
                  </Link>
                  <div className="text-xs text-[var(--muted)]">{[p.office_suburb, p.current_supplier ? `uses ${p.current_supplier}` : ""].filter(Boolean).join(" · ")}</div>
                </td>
                <td className={ui.td}>{p.builder_type?.replace(/ \(.*\)$/, "") || "—"}</td>
                <td className={ui.td}>{p.builds_per_year ?? "—"}</td>
                <td className={ui.td}>{p.build_areas.join(", ") || "—"}</td>
                <td className={ui.td}>
                  <StagePill stage={p.stage} />
                </td>
                <td className={ui.td}>{p.rating || "—"}</td>
                <td className={ui.td + " text-right"}>{estValue(p) ? money(estValue(p)!) : "—"}</td>
                <td className={ui.td}>{dmy(lastVisit[p.id])}</td>
                <td className={ui.td}>
                  {p.next_action || "—"}
                  {p.next_action_date && <div className={`text-xs ${p.next_action_date < today ? "font-semibold text-[var(--bb-bad)]" : "text-[var(--muted)]"}`}>{dmy(p.next_action_date)}</div>}
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-8 text-center text-[var(--muted)]">
                  No prospects match. Add one with New prospect, or from the phone with &ldquo;Spotted a site&rdquo;.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-[var(--muted)]">
        {shown.length} shown · estimated pipeline {money(pipeline)} a year. Est. value = builds per year × average $ per build (set on each builder).
      </p>
    </div>
  );
}
