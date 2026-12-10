"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { createClient } from "@/lib/supabase/client";
import { quoteLabel } from "@/lib/quoteLabel";
import { STAGES, STAGE_STYLES, digits, dueLabel, effectiveStage, staffName, todayISO, type Lead, type Staff, type Stage, type Task } from "@/lib/crm";
import { defaultFollowUpDate, logActivity } from "@/lib/crmActions";

const OPEN_STAGES = STAGES.filter((s) => s !== "Won" && s !== "Lost");
const money = (n: number) => n.toLocaleString("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: 0 });
const short = (n: number) => (n >= 1000 ? `$${Math.round(n / 1000)}k` : money(n));
const chip = (on: boolean) =>
  `rounded-full border px-3.5 py-1.5 text-sm ${on ? "border-[#201f1c] bg-[#201f1c] font-semibold text-white" : "border-[var(--border)] bg-[var(--surface)] text-[var(--muted)]"}`;
const TASK_SELECT = "*, leads:crm_leads(name), customers(name)";

/**
 * The CRM pipeline as one list: every open enquiry, sorted by who to ring next, with its quote value,
 * stage, next follow-up (editable) and owner. Stage tiles at the top filter the list.
 */
export default function PipelineList({
  leads,
  tasks,
  setTasks,
  staff,
  userId,
  supabase,
  setError,
  quoteValues,
  onChangeStage,
}: {
  leads: Lead[];
  tasks: Task[];
  setTasks: React.Dispatch<React.SetStateAction<Task[]>>;
  staff: Staff[];
  userId: string;
  supabase: ReturnType<typeof createClient>;
  setError: (e: string | null) => void;
  quoteValues: Record<string, number>;
  onChangeStage: (lead: Lead, to: Stage) => void;
}) {
  const today = todayISO();
  const [search, setSearch] = useState("");
  const [stageFilter, setStageFilter] = useState<Stage | null>(null);
  const [who, setWho] = useState<"mine" | "all">("all");
  const [cat, setCat] = useState<"all" | "builders" | "others">("all");
  const [showClosed, setShowClosed] = useState(false);
  const [logFor, setLogFor] = useState<Lead | null>(null);

  // The next open follow-up for each enquiry (earliest due date).
  const nextTask = useMemo(() => {
    const m = new Map<string, Task>();
    for (const t of tasks) {
      if (t.done || !t.lead_id) continue;
      const cur = m.get(t.lead_id);
      if (!cur || t.due_date < cur.due_date) m.set(t.lead_id, t);
    }
    return m;
  }, [tasks]);

  const valueOf = (l: Lead) => (l.project_id && quoteValues[l.project_id] != null ? quoteValues[l.project_id] : Number(l.est_value) || 0);
  const isBuilder = (l: Lead) => l.customers?.category === "Builder";

  const base = leads.filter((l) => {
    if (who === "mine" && l.owner_id !== userId) return false;
    if (cat === "builders" && !isBuilder(l)) return false;
    if (cat === "others" && isBuilder(l)) return false;
    return true;
  });

  const q = search.trim().toLowerCase();
  const qDigits = digits(search);
  const rows = base
    .filter((l) => {
      const st = effectiveStage(l);
      if (!showClosed && (st === "Won" || st === "Lost")) return false;
      if (stageFilter && st !== stageFilter) return false;
      if (!q) return true;
      const quote = l.projects ? quoteLabel(l.projects as any).toLowerCase() : "";
      return (
        [l.name, l.suburb, l.address, l.customers?.name, quote].some((v) => (v || "").toLowerCase().includes(q)) ||
        (qDigits.length >= 4 && digits(l.phone).includes(qDigits))
      );
    })
    .map((l) => ({ l, t: nextTask.get(l.id) || null }))
    // Overdue and today first, then enquiries with no follow-up date, then later dates.
    .sort((a, b) => {
      const key = (x: { t: Task | null }) => (x.t ? (x.t.due_date <= today ? `0${x.t.due_date}` : `2${x.t.due_date}`) : "1");
      return key(a).localeCompare(key(b)) || b.l.created_at.localeCompare(a.l.created_at);
    });

  async function setDate(l: Lead, t: Task | null, date: string) {
    setError(null);
    if (t) {
      const { error } = await supabase.from("crm_tasks").update({ due_date: date }).eq("id", t.id);
      if (error) return setError(error.message);
      setTasks((all) => all.map((x) => (x.id === t.id ? { ...x, due_date: date } : x)));
      return;
    }
    const { data, error } = await supabase
      .from("crm_tasks")
      .insert({ title: `Follow up — ${l.name}`, kind: "Call", due_date: date, assigned_to: l.owner_id || userId, lead_id: l.id, customer_id: l.customer_id, created_by: userId })
      .select(TASK_SELECT)
      .single();
    if (error) return setError(error.message);
    setTasks((all) => [...all, data as Task]);
  }

  return (
    <div className="mt-4 flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {OPEN_STAGES.map((s) => {
          const inStage = base.filter((l) => effectiveStage(l) === s);
          const total = inStage.reduce((sum, l) => sum + valueOf(l), 0);
          const on = stageFilter === s;
          return (
            <button
              key={s}
              onClick={() => setStageFilter(on ? null : s)}
              className={`rounded-xl bg-[var(--surface)] px-4 py-3 text-left ${on ? "border-2 border-[#201f1c]" : "border border-[var(--border)] hover:border-[#b1841f]"}`}
            >
              <div className="text-sm font-medium text-[#5f6062]">{s}</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-bold tabular-nums">{inStage.length}</span>
                {total > 0 && <span className="text-sm text-[var(--muted)]">{short(total)}</span>}
              </div>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          aria-label="Search"
          className="min-w-[240px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
          placeholder="Search name, suburb, phone or quote #"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button className={chip(who === "mine")} onClick={() => setWho("mine")}>Mine</button>
        <button className={chip(who === "all")} onClick={() => setWho("all")}>Everyone</button>
        <span className="mx-1 h-5 w-px bg-[var(--border)]" />
        <button className={chip(cat === "builders")} onClick={() => setCat(cat === "builders" ? "all" : "builders")}>Builders</button>
        <button className={chip(cat === "others")} onClick={() => setCat(cat === "others" ? "all" : "others")}>Retro fit &amp; private</button>
        <button className={chip(showClosed)} onClick={() => setShowClosed((v) => !v)}>Show won / lost</button>
      </div>

      <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]">
        <table className="w-full min-w-[980px] text-sm">
          <thead>
            <tr className="bg-[#faf9f6] text-left text-xs text-[#5f6062]">
              <th className="px-4 py-2.5 font-semibold">Customer</th>
              <th className="px-2.5 py-2.5 font-semibold">Quote</th>
              <th className="px-2.5 py-2.5 text-right font-semibold">Value ex GST</th>
              <th className="px-2.5 py-2.5 font-semibold">Stage</th>
              <th className="px-2.5 py-2.5 font-semibold">Next follow-up</th>
              <th className="px-2.5 py-2.5 font-semibold">Owner</th>
              <th className="px-4 py-2.5"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ l, t }) => {
              const st = effectiveStage(l);
              const v = valueOf(l);
              const d = t ? dueLabel(t.due_date, today) : null;
              const closed = st === "Won" || st === "Lost";
              return (
                <tr key={l.id} className="border-t border-[var(--border)] align-middle hover:bg-[#faf9f6]">
                  <td className="px-4 py-2.5">
                    <Link href={`/dashboard/crm/leads/${l.id}`} className="font-semibold hover:underline">
                      {l.name}
                    </Link>
                    <div className="mt-0.5 text-xs text-[var(--muted)]">
                      {[l.suburb, l.customers?.category || (l.customer_id ? null : "Private / retro fit"), l.source].filter(Boolean).join(" · ")}
                    </div>
                    {t?.note && <div className="mt-0.5 text-xs italic text-[#5f6062]">{t.note}</div>}
                  </td>
                  <td className="px-2.5 py-2.5 text-[#5f6062]">
                    {l.projects && l.project_id ? (
                      <Link href={`/dashboard/quotes/${l.project_id}`} className="hover:underline">
                        {quoteLabel(l.projects as any)}
                      </Link>
                    ) : l.site_visits ? (
                      `Site visit SV${l.site_visits.visit_number}`
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-2.5 py-2.5 text-right tabular-nums">{v > 0 ? money(v) : "—"}</td>
                  <td className="px-2.5 py-2.5">
                    <select
                      aria-label={`Stage for ${l.name}`}
                      value={st}
                      onChange={(e) => onChangeStage(l, e.target.value as Stage)}
                      className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${STAGE_STYLES[st]}`}
                    >
                      {STAGES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                    {st === "Lost" && l.lost_reason && <div className="mt-0.5 text-xs text-[var(--muted)]">{l.lost_reason}</div>}
                  </td>
                  <td className="px-2.5 py-2.5">
                    {closed ? (
                      <span className="text-xs text-[var(--muted)]">—</span>
                    ) : (
                      <div className="flex flex-col gap-1">
                        <span className={`text-xs font-semibold ${d ? (d.overdue ? "text-[#b91c1c]" : "text-[#5f6062]") : "text-[#8a6614]"}`}>
                          {d ? d.text : "No date set"}
                        </span>
                        <input
                          type="date"
                          aria-label={`Follow-up date for ${l.name}`}
                          value={t?.due_date || ""}
                          onChange={(e) => e.target.value && setDate(l, t, e.target.value)}
                          className="w-[9.5rem] rounded border border-[var(--border)] px-1.5 py-0.5 text-xs"
                        />
                      </div>
                    )}
                  </td>
                  <td className="px-2.5 py-2.5 text-[#5f6062]">{staffName(staff, l.owner_id).split(" ")[0]}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right">
                    {l.phone ? (
                      <a href={`tel:${digits(l.phone)}`} title={l.phone} className="mr-1.5 inline-block rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[#201f1c] hover:border-[#b1841f]">
                        Call
                      </a>
                    ) : null}
                    <button onClick={() => setLogFor(l)} className="rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs font-medium hover:border-[#b1841f]">
                      Log
                    </button>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-sm text-[var(--muted)]">
                  Nothing matches.{stageFilter ? " Click the stage tile again to clear the filter." : ""}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-[var(--muted)]">
        Click a name to open the CRM file. Change a follow-up by picking a new date. Click a stage tile to show only that stage. Values are the quote ex GST (or the enquiry&apos;s estimate).
      </p>

      {logFor && (
        <LogBox
          lead={logFor}
          current={nextTask.get(logFor.id) || null}
          userId={userId}
          supabase={supabase}
          onClose={() => setLogFor(null)}
          onSaved={(doneId, added) => {
            setTasks((all) => [...all.map((x) => (x.id === doneId ? { ...x, done: true } : x)), ...(added ? [added] : [])]);
            setLogFor(null);
          }}
        />
      )}
    </div>
  );
}

/** Log a call / email / note and set the next follow-up in one go. */
function LogBox({
  lead,
  current,
  userId,
  supabase,
  onClose,
  onSaved,
}: {
  lead: Lead;
  current: Task | null;
  userId: string;
  supabase: ReturnType<typeof createClient>;
  onClose: () => void;
  onSaved: (doneTaskId: string | null, added: Task | null) => void;
}) {
  const [kind, setKind] = useState("Call");
  const [note, setNote] = useState("");
  const [next, setNext] = useState(defaultFollowUpDate());
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    if (!note.trim()) return setErr("Add a short note about the call.");
    setSaving(true);
    setErr(null);
    const e = await logActivity(supabase, { kind, note: note.trim(), lead_id: lead.id, customer_id: lead.customer_id }, userId);
    if (e) {
      setSaving(false);
      return setErr(e);
    }
    if (current) {
      await supabase.from("crm_tasks").update({ done: true, done_at: new Date().toISOString(), done_by: userId }).eq("id", current.id);
    }
    let added: Task | null = null;
    if (next) {
      const { data, error } = await supabase
        .from("crm_tasks")
        .insert({ title: `Follow up — ${lead.name}`, kind: "Call", due_date: next, assigned_to: lead.owner_id || userId, lead_id: lead.id, customer_id: lead.customer_id, created_by: userId })
        .select(TASK_SELECT)
        .single();
      if (error) {
        setSaving(false);
        return setErr(`Logged, but the next follow-up wasn't saved: ${error.message}`);
      }
      added = data as Task;
    }
    onSaved(current?.id ?? null, added);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md rounded-xl bg-[var(--surface)] p-5 shadow-xl">
        <h3 className="font-semibold">Log for {lead.name}</h3>
        <div className="mt-3 flex gap-2">
          {["Call", "Email", "Note"].map((k) => (
            <button key={k} onClick={() => setKind(k)} className={chip(kind === k)}>
              {k}
            </button>
          ))}
        </div>
        <label className="mt-3 flex flex-col gap-1 text-sm">
          What happened?
          <textarea
            rows={3}
            autoFocus
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. No answer, left a message / Wants to go ahead after Christmas"
            className="rounded-lg border border-[var(--border)] px-3 py-2"
          />
        </label>
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          {["No answer, left a message", "Still deciding", "Getting other quotes"].map((s) => (
            <button key={s} onClick={() => setNote(note ? `${note} ${s}` : s)} className="rounded-full border border-[var(--border)] px-2.5 py-1 hover:border-[#b1841f]">
              {s}
            </button>
          ))}
        </div>
        <label className="mt-3 flex flex-col gap-1 text-sm">
          Next follow-up <span className="text-xs text-[var(--muted)]">(clear it for none{current ? "; the current follow-up is marked done" : ""})</span>
          <input type="date" value={next} onChange={(e) => setNext(e.target.value)} className="rounded-lg border border-[var(--border)] px-3 py-2" />
        </label>
        <p className="mt-2 text-xs text-[var(--muted)]">Won or lost? Change the stage in the list instead.</p>
        {err && <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">{err}</div>}
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onClose} className="px-3 py-2 text-sm text-[var(--muted)]">
            Cancel
          </button>
          <button onClick={save} disabled={saving} className="rounded-lg bg-[#201f1c] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
