"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { siteAddress } from "@/lib/siteAddress";
import { LOST_REASONS } from "@/lib/crm";
import { type Project, type ProjectLine, DateFilter, useDateRange, inRange, computeProjectValueEx } from "./reportShared";

const fmtWhole = (n: number) => n.toLocaleString("en-AU", { style: "currency", currency: "AUD", minimumFractionDigits: 0, maximumFractionDigits: 0 });

/**
 * Lost & cancelled quotes: how many, how much, why, and for which customers.
 * - A quote and its revisions (Q1125, Q1125-A…) count once: the latest version, as in Quotes win/loss.
 * - Dated by when it was marked Lost / Cancelled (from the change history) where that was recorded,
 *   otherwise by the quote date. The range filter uses that date.
 * - Reasons and notes come from the quote (lost_reason / lost_note, migration 0107).
 */

type Extra = { lost_reason: string | null; lost_note: string | null };
type Marked = { at: string; by: string | null };
type Row = {
  p: Project;
  value: number;
  outcome: "Lost" | "Cancelled";
  reason: string;
  note: string;
  date: string;
  dateIsMarked: boolean;
  markedBy: string | null;
  customer: string;
  site: string;
  versions: number;
};

const NO_REASON = "No reason given";
const melbDate = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" });
const dmy = (iso: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "—");
const label = (p: Project) => `Q${p.quote_number}${p.revision_letter ? `-${p.revision_letter}` : ""}`;

export default function LostCancelledReport({ projects, projectLines }: { projects: Project[]; projectLines: ProjectLine[] }) {
  const { preset, setPreset, customStart, setCustomStart, customEnd, setCustomEnd, range } = useDateRange("quarter");
  const [show, setShow] = useState<"both" | "Lost" | "Cancelled">("both");
  const [jobType, setJobType] = useState<"all" | "install" | "supply">("all");
  const [search, setSearch] = useState("");
  const [extra, setExtra] = useState<Record<string, Extra> | null>(null);
  const [extraMissing, setExtraMissing] = useState(false);
  const [marked, setMarked] = useState<Record<string, Marked>>({});
  const [openReason, setOpenReason] = useState<string | null>(null);

  // A quote and its revisions count once: the latest version that isn't Superseded.
  const current = useMemo(() => {
    const fam = new Map<number, Project[]>();
    for (const p of projects) fam.set(p.quote_number, [...(fam.get(p.quote_number) ?? []), p]);
    const out: { p: Project; versions: number }[] = [];
    fam.forEach((vs) => {
      const sorted = [...vs].sort((a, b) => (a.revision_letter || "").localeCompare(b.revision_letter || ""));
      const live = sorted.filter((v) => v.outcome !== "Superseded");
      const pick = (live.length ? live : sorted)[(live.length ? live : sorted).length - 1];
      out.push({ p: pick, versions: vs.length });
    });
    return out.filter(({ p }) => (p.outcome === "Lost" || p.outcome === "Cancelled") && !p.archived);
  }, [projects]);

  const ids = useMemo(() => current.map((c) => c.p.id), [current]);

  // Reasons / notes and the date each quote was marked, read here so the rest of Reports never depends on them.
  useEffect(() => {
    if (!ids.length) {
      setExtra({});
      return;
    }
    const supabase = createClient();
    let alive = true;
    (async () => {
      const ex: Record<string, Extra> = {};
      let missing = false;
      for (let i = 0; i < ids.length; i += 150) {
        const chunk = ids.slice(i, i + 150);
        const { data, error } = await supabase.from("projects").select("id, lost_reason, lost_note").in("id", chunk);
        if (error) {
          missing = true;
          break;
        }
        for (const r of (data ?? []) as any[]) ex[r.id] = { lost_reason: r.lost_reason, lost_note: r.lost_note };
      }
      const mk: Record<string, Marked> = {};
      for (let i = 0; i < ids.length; i += 150) {
        const chunk = ids.slice(i, i + 150);
        const { data } = await supabase
          .from("audit_log")
          .select("entity_id, created_at, user_name, details")
          .eq("entity_type", "quote")
          .in("entity_id", chunk)
          .or("details.ilike.%→ Lost%,details.ilike.%→ Cancelled%")
          .order("created_at", { ascending: true });
        // The latest time it was marked wins.
        for (const r of (data ?? []) as any[]) mk[r.entity_id] = { at: r.created_at, by: r.user_name ?? null };
      }
      if (!alive) return;
      setExtra(ex);
      setExtraMissing(missing);
      setMarked(mk);
    })();
    return () => {
      alive = false;
    };
  }, [ids]);

  const linesBy = useMemo(() => {
    const m = new Map<string, ProjectLine[]>();
    for (const l of projectLines) m.set(l.project_id, [...(m.get(l.project_id) ?? []), l]);
    return m;
  }, [projectLines]);

  const rows: Row[] = useMemo(() => {
    const q = search.trim().toLowerCase();
    return current
      .map(({ p, versions }) => {
        const mk = marked[p.id];
        const date = mk ? melbDate(mk.at) : (p.entry_date || "").slice(0, 10);
        const e = extra?.[p.id];
        return {
          p,
          versions,
          value: computeProjectValueEx(p, linesBy.get(p.id) || []),
          outcome: p.outcome as "Lost" | "Cancelled",
          reason: e?.lost_reason?.trim() || NO_REASON,
          note: e?.lost_note?.trim() || "",
          date,
          dateIsMarked: !!mk,
          markedBy: mk?.by ?? null,
          customer: p.customers?.name || p.contact_name || "—",
          site: siteAddress(p) || "—",
        };
      })
      .filter((r) => inRange(r.date, range.start, range.end))
      .filter((r) => show === "both" || r.outcome === show)
      .filter((r) => (jobType === "all" ? true : jobType === "supply" ? r.p.job_type === "SUPPLY ONLY" : r.p.job_type !== "SUPPLY ONLY"))
      .filter((r) => !q || [label(r.p), r.customer, r.site, r.reason, r.note].some((s) => s.toLowerCase().includes(q)))
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.p.quote_number - a.p.quote_number));
  }, [current, marked, extra, linesBy, range.start, range.end, show, jobType, search]);

  // Win rate context: won vs lost quotes created in the same range (same family rule).
  const wonInRange = useMemo(() => {
    const fam = new Map<number, Project[]>();
    for (const p of projects) fam.set(p.quote_number, [...(fam.get(p.quote_number) ?? []), p]);
    let won = 0;
    fam.forEach((vs) => {
      const live = vs.filter((v) => v.outcome !== "Superseded");
      if (live.some((v) => (v.outcome === "Accepted" || v.outcome === "Complete") && !v.archived)) {
        const first = vs.map((v) => (v.entry_date || "").slice(0, 10)).sort()[0];
        if (inRange(first, range.start, range.end)) won++;
      }
    });
    return won;
  }, [projects, range.start, range.end]);

  const lost = rows.filter((r) => r.outcome === "Lost");
  const cancelled = rows.filter((r) => r.outcome === "Cancelled");
  const sum = (rs: Row[]) => rs.reduce((a, r) => a + r.value, 0);
  const noReason = rows.filter((r) => r.reason === NO_REASON).length;

  const byReason = useMemo(() => {
    const m = new Map<string, { outcome: string; reason: string; rows: Row[] }>();
    for (const r of rows) {
      const k = `${r.outcome}|${r.reason}`;
      if (!m.has(k)) m.set(k, { outcome: r.outcome, reason: r.reason, rows: [] });
      m.get(k)!.rows.push(r);
    }
    return Array.from(m.values()).sort((a, b) => (a.outcome !== b.outcome ? (a.outcome === "Lost" ? -1 : 1) : b.rows.length - a.rows.length || sum(b.rows) - sum(a.rows)));
  }, [rows]);

  const byCustomer = useMemo(() => {
    const m = new Map<string, { customer: string; lost: number; cancelled: number; value: number }>();
    for (const r of rows) {
      const c = m.get(r.customer) ?? { customer: r.customer, lost: 0, cancelled: 0, value: 0 };
      if (r.outcome === "Lost") c.lost++;
      else c.cancelled++;
      c.value += r.value;
      m.set(r.customer, c);
    }
    return Array.from(m.values()).sort((a, b) => b.lost + b.cancelled - (a.lost + a.cancelled) || b.value - a.value).slice(0, 15);
  }, [rows]);

  function exportCsv() {
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const head = ["Quote", "Date", "Date source", "Marked by", "Customer", "Site address", "Job type", "Value ex GST", "Outcome", "Reason", "Note"];
    const body = rows.map((r) =>
      [label(r.p), dmy(r.date), r.dateIsMarked ? "Marked" : "Quote date", r.markedBy || "", r.customer, r.site, r.p.job_type || "", r.value.toFixed(2), r.outcome, r.reason, r.note].map(esc).join(",")
    );
    const blob = new Blob([[head.map(esc).join(","), ...body].join("\r\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `lost-cancelled-quotes.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const pill = (active: boolean) =>
    `rounded-lg px-3 py-1.5 text-sm ${active ? "bg-accent text-white" : "border border-[var(--border)] text-[var(--muted)]"}`;
  const card = (title: string, value: string, sub?: string, warn?: boolean) => (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="text-xs text-[var(--muted)]">{title}</div>
      <div className={`mt-1 text-2xl font-bold ${warn ? "text-[var(--bb-bad)]" : ""}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-[var(--muted)]">{sub}</div>}
    </div>
  );
  const outcomeChip = (o: string) => (
    <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${o === "Lost" ? "bg-[#fde2e1] text-[#a1271f]" : "bg-[#eceae4] text-[#55524b]"}`}>{o}</span>
  );
  const lostRate = wonInRange + lost.length > 0 ? Math.round((lost.length / (wonInRange + lost.length)) * 100) : null;

  return (
    <div className="mt-6">
      <DateFilter preset={preset} setPreset={setPreset} customStart={customStart} setCustomStart={setCustomStart} customEnd={customEnd} setCustomEnd={setCustomEnd} />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className={pill(show === "both")} onClick={() => setShow("both")}>Lost &amp; cancelled</button>
        <button type="button" className={pill(show === "Lost")} onClick={() => setShow("Lost")}>Lost only</button>
        <button type="button" className={pill(show === "Cancelled")} onClick={() => setShow("Cancelled")}>Cancelled only</button>
        <span className="mx-1 h-6 w-px bg-[var(--border)]" aria-hidden="true" />
        <button type="button" className={pill(jobType === "all")} onClick={() => setJobType("all")}>All job types</button>
        <button type="button" className={pill(jobType === "install")} onClick={() => setJobType("install")}>Supply &amp; install</button>
        <button type="button" className={pill(jobType === "supply")} onClick={() => setJobType("supply")}>Supply only</button>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search quote, customer, reason…"
          aria-label="Search"
          className="ml-auto w-64 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm"
        />
      </div>

      {extraMissing && (
        <div className="mt-4 rounded-lg bg-[#fff4d6] px-4 py-3 text-sm text-[#7a5a0f]">Reasons and notes need database update 0107 run in Supabase. The list below shows every quote as &quot;No reason given&quot; until then.</div>
      )}

      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {card("Lost", String(lost.length), `${fmtWhole(sum(lost))} ex GST`)}
        {card("Cancelled", String(cancelled.length), `${fmtWhole(sum(cancelled))} ex GST`)}
        {card("Lost rate", lostRate == null ? "—" : `${lostRate}%`, `${lost.length} lost v ${wonInRange} won quoted in this range`)}
        {card("No reason given", String(noReason), noReason ? "Add a reason on the quote's Outcome" : "Every quote has a reason", noReason > 0)}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section>
          <h2 className="text-base font-semibold">Why</h2>
          <p className="text-xs text-[var(--muted)]">Click a reason to see the quotes.</p>
          <div className="mt-2 overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-[var(--muted)]">
                <tr>
                  <th className="px-3 py-2 font-medium">Reason</th>
                  <th className="px-3 py-2 font-medium">Outcome</th>
                  <th className="px-3 py-2 text-right font-medium">Quotes</th>
                  <th className="px-3 py-2 text-right font-medium">Value ex GST</th>
                  <th className="px-3 py-2 text-right font-medium">Share</th>
                </tr>
              </thead>
              <tbody>
                {byReason.length === 0 && (
                  <tr><td colSpan={5} className="px-3 py-6 text-center text-[var(--muted)]">Nothing lost or cancelled in this range.</td></tr>
                )}
                {byReason.map((g) => {
                  const key = `${g.outcome}|${g.reason}`;
                  const open = openReason === key;
                  const total = g.outcome === "Lost" ? lost.length : cancelled.length;
                  return (
                    <Fragment key={key}>
                      <tr className="border-t border-[var(--border)]">
                        <td className="px-3 py-2">
                          <button type="button" aria-expanded={open} onClick={() => setOpenReason(open ? null : key)} className="flex items-center gap-1.5 text-left hover:text-accent">
                            <span aria-hidden="true" className={`inline-block text-xs ${open ? "rotate-90" : ""}`}>▶</span>
                            <span className={g.reason === NO_REASON ? "italic text-[var(--muted)]" : "font-medium"}>{g.reason}</span>
                          </button>
                        </td>
                        <td className="px-3 py-2">{outcomeChip(g.outcome)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{g.rows.length}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmtWhole(sum(g.rows))}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{total ? Math.round((g.rows.length / total) * 100) : 0}%</td>
                      </tr>
                      {open && (
                        <tr className="border-t border-[var(--border)] bg-black/[0.035]">
                          <td colSpan={5} className="px-3 py-2">
                            <ul className="space-y-1">
                              {g.rows.map((r) => (
                                <li key={r.p.id} className="flex flex-wrap gap-x-3 text-xs">
                                  <a href={`/dashboard/quotes/${r.p.id}`} className="font-semibold text-accent hover:underline">{label(r.p)}</a>
                                  <span>{r.customer}</span>
                                  <span className="text-[var(--muted)]">{r.site}</span>
                                  <span className="tabular-nums">{fmtWhole(r.value)}</span>
                                  {r.note && <span className="italic text-[var(--muted)]">“{r.note}”</span>}
                                </li>
                              ))}
                            </ul>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-1 text-xs text-[var(--muted)]">Lost reasons offered on a quote: {LOST_REASONS.join(", ")}.</p>
        </section>

        <section>
          <h2 className="text-base font-semibold">By customer</h2>
          <p className="text-xs text-[var(--muted)]">Customers with the most lost or cancelled quotes (top 15).</p>
          <div className="mt-2 overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-[var(--muted)]">
                <tr>
                  <th className="px-3 py-2 font-medium">Customer</th>
                  <th className="px-3 py-2 text-right font-medium">Lost</th>
                  <th className="px-3 py-2 text-right font-medium">Cancelled</th>
                  <th className="px-3 py-2 text-right font-medium">Value ex GST</th>
                </tr>
              </thead>
              <tbody>
                {byCustomer.length === 0 && (
                  <tr><td colSpan={4} className="px-3 py-6 text-center text-[var(--muted)]">—</td></tr>
                )}
                {byCustomer.map((c) => (
                  <tr key={c.customer} className="border-t border-[var(--border)]">
                    <td className="px-3 py-2">
                      <button type="button" className="text-left hover:text-accent hover:underline" onClick={() => setSearch(c.customer)} title="Show this customer's quotes below">{c.customer}</button>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{c.lost || ""}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{c.cancelled || ""}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtWhole(c.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section className="mt-6">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">All lost &amp; cancelled quotes ({rows.length})</h2>
            <p className="text-xs text-[var(--muted)]">Date = when it was marked Lost / Cancelled; quotes marked before this was recorded use the quote date (shown grey).</p>
          </div>
          <button type="button" onClick={exportCsv} disabled={!rows.length} className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm hover:border-accent disabled:opacity-50">Export CSV</button>
        </div>
        <div className="mt-2 overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]">
          <table className="w-full min-w-[960px] text-sm">
            <thead className="text-left text-xs text-[var(--muted)]">
              <tr>
                <th className="px-3 py-2 font-medium">Quote</th>
                <th className="px-3 py-2 font-medium">Date</th>
                <th className="px-3 py-2 font-medium">Customer</th>
                <th className="px-3 py-2 font-medium">Site address</th>
                <th className="px-3 py-2 font-medium">Job type</th>
                <th className="px-3 py-2 text-right font-medium">Value ex GST</th>
                <th className="px-3 py-2 font-medium">Outcome</th>
                <th className="px-3 py-2 font-medium">Reason / note</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr><td colSpan={8} className="px-3 py-6 text-center text-[var(--muted)]">{extra === null ? "Loading…" : "Nothing lost or cancelled in this range."}</td></tr>
              )}
              {rows.map((r) => (
                <tr key={r.p.id} className="border-t border-[var(--border)] align-top">
                  <td className="px-3 py-2 whitespace-nowrap">
                    <a href={`/dashboard/quotes/${r.p.id}`} className="font-semibold text-accent hover:underline">{label(r.p)}</a>
                    {r.versions > 1 && <div className="text-xs text-[var(--muted)]">{r.versions} versions</div>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span className={r.dateIsMarked ? "" : "text-[var(--muted)]"}>{dmy(r.date)}</span>
                    {r.markedBy && <div className="text-xs text-[var(--muted)]">{r.markedBy}</div>}
                  </td>
                  <td className="px-3 py-2">{r.customer}</td>
                  <td className="px-3 py-2">{r.site}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{r.p.job_type || "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtWhole(r.value)}</td>
                  <td className="px-3 py-2">{outcomeChip(r.outcome)}</td>
                  <td className="px-3 py-2">
                    <div className={r.reason === NO_REASON ? "italic text-[var(--muted)]" : ""}>{r.reason}</div>
                    {r.note && <div className="text-xs text-[var(--muted)]">{r.note}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
