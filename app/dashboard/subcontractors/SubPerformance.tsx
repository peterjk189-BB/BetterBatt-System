"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { logAudit } from "@/lib/audit";

export const REPORT_KINDS = ["Builder feedback", "Quality of work", "Behaviour", "Stock / theft", "Safety", "Attendance", "Other"] as const;
const RATINGS = ["Positive", "Neutral", "Negative"] as const;

type Report = {
  id: string;
  subcontractor_id: string;
  report_date: string;
  kind: string;
  rating: "Positive" | "Neutral" | "Negative";
  severity: "Minor" | "Serious" | null;
  customer_id: string | null;
  reported_by: string | null;
  job_ref: string | null;
  details: string;
  action_taken: string | null;
  status: "Open" | "Resolved";
  resolved_at: string | null;
  created_at: string;
};

type Draft = {
  report_date: string;
  kind: string;
  rating: Report["rating"];
  severity: "" | "Minor" | "Serious";
  customer_id: string;
  reported_by: string;
  job_ref: string;
  details: string;
  action_taken: string;
  status: Report["status"];
};

const today = () => new Date().toISOString().slice(0, 10);
const blank = (): Draft => ({
  report_date: today(),
  kind: "Builder feedback",
  rating: "Positive",
  severity: "",
  customer_id: "",
  reported_by: "",
  job_ref: "",
  details: "",
  action_taken: "",
  status: "Resolved",
});

const inputCls = "w-full rounded-lg border border-[var(--border)] bg-white px-3 py-2 text-sm";
const RATING_STYLE: Record<string, string> = {
  Positive: "bg-green-100 text-green-800",
  Neutral: "bg-gray-200 text-gray-700",
  Negative: "bg-[#fde8e8] text-[#b91c1c]",
};

/** A concern is anything negative that hasn't been resolved yet. */
export const isOpenConcern = (r: { rating: string; status: string }) => r.rating === "Negative" && r.status === "Open";

const fmt = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });

/**
 * Builder feedback and conduct concerns (e.g. stock theft, behaviour on site) about a
 * subcontractor, kept separate from job inspections. Office and admin only.
 */
export default function SubPerformance({ subcontractorId, subcontractorName, isAdmin }: { subcontractorId: string; subcontractorName: string; isAdmin: boolean }) {
  const supabase = createClient();
  const [reports, setReports] = useState<Report[]>([]);
  const [builders, setBuilders] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [missingTable, setMissingTable] = useState(false);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [draft, setDraft] = useState<Draft>(blank());
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "concerns" | "feedback">("all");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [{ data, error }, { data: custs }] = await Promise.all([
        supabase.from("subcontractor_reports").select("*").eq("subcontractor_id", subcontractorId).order("report_date", { ascending: false }).order("created_at", { ascending: false }),
        supabase.from("customers").select("id, name").eq("archived", false).order("name"),
      ]);
      if (cancelled) return;
      if (error) setMissingTable(true);
      setReports((data as Report[]) ?? []);
      setBuilders((custs as { id: string; name: string }[]) ?? []);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subcontractorId]);

  const builderName = (id: string | null) => builders.find((b) => b.id === id)?.name ?? "";

  function startNew() {
    setDraft(blank());
    setEditing("new");
    setErr(null);
  }

  function startEdit(r: Report) {
    setDraft({
      report_date: r.report_date,
      kind: r.kind,
      rating: r.rating,
      severity: r.severity ?? "",
      customer_id: r.customer_id ?? "",
      reported_by: r.reported_by ?? "",
      job_ref: r.job_ref ?? "",
      details: r.details,
      action_taken: r.action_taken ?? "",
      status: r.status,
    });
    setEditing(r.id);
    setErr(null);
  }

  // Changing the type nudges sensible defaults: feedback is usually praise and closed;
  // a concern starts negative and open until it's dealt with.
  function setKind(kind: string) {
    const concern = kind !== "Builder feedback";
    setDraft((d) => ({
      ...d,
      kind,
      rating: concern ? "Negative" : d.rating,
      status: concern ? "Open" : d.status,
      severity: concern && !d.severity ? (kind === "Stock / theft" ? "Serious" : "Minor") : d.severity,
    }));
  }

  function setRating(rating: Report["rating"]) {
    setDraft((d) => ({ ...d, rating, status: rating === "Negative" ? "Open" : "Resolved", severity: rating === "Negative" ? d.severity || "Minor" : "" }));
  }

  async function save() {
    if (!draft.details.trim()) return setErr("Please describe what happened or what the builder said.");
    setSaving(true);
    setErr(null);
    const negative = draft.rating === "Negative";
    const payload = {
      subcontractor_id: subcontractorId,
      report_date: draft.report_date || today(),
      kind: draft.kind,
      rating: draft.rating,
      severity: negative ? draft.severity || "Minor" : null,
      customer_id: draft.customer_id || null,
      reported_by: draft.reported_by.trim() || null,
      job_ref: draft.job_ref.trim() || null,
      details: draft.details.trim(),
      action_taken: draft.action_taken.trim() || null,
      status: negative ? draft.status : "Resolved",
      resolved_at: negative && draft.status === "Open" ? null : new Date().toISOString(),
    };
    const q =
      editing === "new"
        ? supabase.from("subcontractor_reports").insert(payload).select().single()
        : supabase.from("subcontractor_reports").update(payload).eq("id", editing as string).select().single();
    const { data, error } = await q;
    setSaving(false);
    if (error || !data) return setErr(error?.message || "Couldn't save.");
    const saved = data as Report;
    setReports((prev) =>
      (editing === "new" ? [saved, ...prev] : prev.map((r) => (r.id === saved.id ? saved : r))).sort(
        (a, b) => b.report_date.localeCompare(a.report_date) || b.created_at.localeCompare(a.created_at)
      )
    );
    logAudit(supabase, {
      eventType: editing === "new" ? "create" : "update",
      entityType: "subcontractor",
      entityId: subcontractorId,
      entityLabel: subcontractorName,
      details: `Performance report: ${saved.kind} (${saved.rating}${saved.severity ? `, ${saved.severity}` : ""}) - ${saved.status}`,
    });
    setEditing(null);
  }

  async function remove(r: Report) {
    if (!confirm("Delete this report? This can't be undone.")) return;
    const { error } = await supabase.from("subcontractor_reports").delete().eq("id", r.id);
    if (error) return alert(error.message);
    setReports((prev) => prev.filter((x) => x.id !== r.id));
    logAudit(supabase, {
      eventType: "delete",
      entityType: "subcontractor",
      entityId: subcontractorId,
      entityLabel: subcontractorName,
      details: `Deleted performance report: ${r.kind} from ${r.report_date}`,
    });
  }

  const positives = reports.filter((r) => r.rating === "Positive").length;
  const negatives = reports.filter((r) => r.rating === "Negative").length;
  const open = reports.filter(isOpenConcern);
  const shown = reports.filter((r) => (filter === "all" ? true : filter === "concerns" ? r.rating === "Negative" : r.kind === "Builder feedback"));

  const form = (
    <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[#faf9f7] p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          Date
          <input type="date" className={inputCls} value={draft.report_date} onChange={(e) => setDraft({ ...draft, report_date: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Type
          <select className={inputCls} value={draft.kind} onChange={(e) => setKind(e.target.value)}>
            {REPORT_KINDS.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
      </div>
      <div>
        <span className="text-sm">How it reflects on them</span>
        <div className="mt-1 flex gap-2">
          {RATINGS.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={draft.rating === r}
              onClick={() => setRating(r)}
              className={`flex-1 rounded-lg border py-2 text-sm ${draft.rating === r ? "border-[#1f2328] bg-[#1f2328] font-semibold text-white" : "border-[var(--border)] bg-white"}`}
            >
              {r}
            </button>
          ))}
        </div>
      </div>
      {draft.rating === "Negative" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm">
            Severity
            <select className={inputCls} value={draft.severity || "Minor"} onChange={(e) => setDraft({ ...draft, severity: e.target.value as Draft["severity"] })}>
              <option>Minor</option>
              <option>Serious</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Status
            <select className={inputCls} value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value as Draft["status"] })}>
              <option>Open</option>
              <option>Resolved</option>
            </select>
          </label>
        </div>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-sm">
          Builder
          <select className={inputCls} value={draft.customer_id} onChange={(e) => setDraft({ ...draft, customer_id: e.target.value })}>
            <option value="">None / internal</option>
            {builders.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Reported by
          <input className={inputCls} value={draft.reported_by} onChange={(e) => setDraft({ ...draft, reported_by: e.target.value })} placeholder="e.g. site supervisor" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Job / site
          <input className={inputCls} value={draft.job_ref} onChange={(e) => setDraft({ ...draft, job_ref: e.target.value })} placeholder="Job no. or address" />
        </label>
      </div>
      <label className="flex flex-col gap-1 text-sm">
        What happened *
        <textarea rows={3} className={inputCls} value={draft.details} onChange={(e) => setDraft({ ...draft, details: e.target.value })} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Action taken
        <textarea rows={2} className={inputCls} value={draft.action_taken} onChange={(e) => setDraft({ ...draft, action_taken: e.target.value })} placeholder="e.g. Spoke to him on 7 Dec, stock count done, warning given" />
      </label>
      {err && <p className="text-sm text-[#b91c1c]">{err}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={save} disabled={saving} className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
          {saving ? "Saving..." : "Save report"}
        </button>
        <button type="button" onClick={() => setEditing(null)} className="rounded-lg border border-[var(--border)] bg-white px-4 py-2 text-sm">
          Cancel
        </button>
      </div>
    </div>
  );

  return (
    <div className="mt-6 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold uppercase tracking-wide text-[var(--muted)]">Performance &amp; conduct</h3>
          <p className="mt-1 text-xs text-[var(--muted)]">Builder feedback and any concerns, such as behaviour or stock going missing. Separate from inspections; office only.</p>
        </div>
        {!missingTable && editing === null && (
          <button type="button" onClick={startNew} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white">
            + Add report
          </button>
        )}
      </div>

      {missingTable ? (
        <p className="mt-3 rounded-lg bg-[#fff4d6] p-3 text-sm text-[#7a5a0f]">Run migration 0119_subcontractor_performance.sql in Supabase to turn this on.</p>
      ) : loading ? (
        <p className="mt-3 text-sm text-[var(--muted)]">Loading...</p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            <span className="rounded-full bg-green-100 px-2.5 py-1 font-medium text-green-800">{positives} positive</span>
            <span className="rounded-full bg-[#fde8e8] px-2.5 py-1 font-medium text-[#b91c1c]">{negatives} negative</span>
            <span className={`rounded-full px-2.5 py-1 font-semibold ${open.length ? "bg-[#b91c1c] text-white" : "bg-gray-200 text-gray-700"}`}>
              {open.length} open concern{open.length === 1 ? "" : "s"}
            </span>
          </div>

          {editing === "new" && <div className="mt-4">{form}</div>}

          {reports.length > 0 && (
            <div className="mt-4 flex gap-1 text-sm">
              {(
                [
                  ["all", "All"],
                  ["concerns", "Concerns"],
                  ["feedback", "Builder feedback"],
                ] as const
              ).map(([k, t]) => (
                <button key={k} type="button" onClick={() => setFilter(k)} className={`rounded-full px-3 py-1 ${filter === k ? "bg-[#1f2328] text-white" : "text-[var(--muted)]"}`}>
                  {t}
                </button>
              ))}
            </div>
          )}

          <ul className="mt-3 space-y-3">
            {shown.map((r) =>
              editing === r.id ? (
                <li key={r.id}>{form}</li>
              ) : (
                <li key={r.id} className={`rounded-xl border bg-white p-4 ${isOpenConcern(r) ? "border-[#f3b4b4]" : "border-[var(--border)]"}`}>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-[#1f2328]">{fmt(r.report_date)}</span>
                    <span className="rounded-full border border-[var(--border)] px-2 py-0.5">{r.kind}</span>
                    <span className={`rounded-full px-2 py-0.5 font-medium ${RATING_STYLE[r.rating]}`}>{r.rating}</span>
                    {r.severity && <span className={`rounded-full px-2 py-0.5 font-semibold ${r.severity === "Serious" ? "bg-[#b91c1c] text-white" : "bg-[#fff4d6] text-[#7a5a0f]"}`}>{r.severity}</span>}
                    {r.rating === "Negative" && (
                      <span className={`rounded-full px-2 py-0.5 font-medium ${r.status === "Open" ? "bg-[#fff4d6] text-[#7a5a0f]" : "bg-gray-200 text-gray-700"}`}>{r.status}</span>
                    )}
                  </div>
                  <p className="mt-2 whitespace-pre-line text-sm">{r.details}</p>
                  {(r.customer_id || r.reported_by || r.job_ref) && (
                    <p className="mt-1 text-xs text-[var(--muted)]">{[builderName(r.customer_id), r.reported_by, r.job_ref].filter(Boolean).join(" · ")}</p>
                  )}
                  {r.action_taken && (
                    <p className="mt-2 whitespace-pre-line rounded-lg bg-[#f7f6f3] p-2 text-xs">
                      <strong>Action taken:</strong> {r.action_taken}
                    </p>
                  )}
                  <div className="mt-2 flex gap-3 text-xs">
                    <button type="button" onClick={() => startEdit(r)} className="text-accent hover:underline">
                      {isOpenConcern(r) ? "Update / resolve" : "Edit"}
                    </button>
                    {isAdmin && (
                      <button type="button" onClick={() => remove(r)} className="text-[var(--muted)] hover:underline">
                        Delete
                      </button>
                    )}
                  </div>
                </li>
              )
            )}
            {reports.length === 0 && editing !== "new" && <li className="text-sm text-[var(--muted)]">No reports yet.</li>}
          </ul>
        </>
      )}
    </div>
  );
}
