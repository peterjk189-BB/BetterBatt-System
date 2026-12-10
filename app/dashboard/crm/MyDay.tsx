"use client";

import { useState } from "react";
import Link from "next/link";
import type { createClient } from "@/lib/supabase/client";
import { quoteLabel } from "@/lib/quoteLabel";
import {
  LOST_REASONS,
  STAGES,
  addBusinessDaysISO,
  addDaysISO,
  digits,
  dueLabel,
  effectiveStage,
  nextCheckin,
  staffName,
  todayISO,
  type Lead,
  type Staff,
  type Task,
} from "@/lib/crm";
import { defaultFollowUpDate, logActivity, moveStage } from "@/lib/crmActions";

type Customer = { id: string; name: string; category: string; contact_phone: string | null; checkin_every_days: number | null; last_contact_at: string | null; crm_owner_id: string | null };

const OPEN_STAGES = STAGES.filter((s) => s !== "Won" && s !== "Lost");
const STAGE_DOT: Record<string, string> = { "New enquiry": "#9aa3b2", "Site visit booked": "#5ac8fa", "Quote sent": "#fdb930", "Following up": "#b1841f" };
const TASK_SELECT = "*, leads:crm_leads(name), customers(name)";
const money = (n: number) => n.toLocaleString("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: 0 });
const short = (n: number) => (n >= 1000 ? `$${Math.round(n / 1000)}k` : money(n));
const chip = (on: boolean) =>
  `rounded-full border px-3.5 py-1.5 text-sm ${on ? "border-[#201f1c] bg-[#201f1c] font-semibold text-white" : "border-[var(--border)] bg-[var(--surface)] text-[var(--muted)]"}`;
const btn = "rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm hover:border-[#b1841f]";

/** End of this week (Sunday) as YYYY-MM-DD. */
function endOfWeek(today: string) {
  const dow = new Date(today + "T00:00:00").getDay(); // 0 = Sun
  return addDaysISO(today, dow === 0 ? 0 : 7 - dow);
}

/**
 * CRM home ("My day"): the follow-ups that need doing now, with one-click Call, Log & done and Move date.
 * Pipeline totals, builders gone quiet and enquiries with no follow-up sit beside it.
 */
export default function MyDay({
  leads,
  setLeads,
  tasks,
  setTasks,
  customers,
  staff,
  userId,
  supabase,
  setError,
  quoteValues,
  openPipeline,
}: {
  leads: Lead[];
  setLeads: React.Dispatch<React.SetStateAction<Lead[]>>;
  tasks: Task[];
  setTasks: React.Dispatch<React.SetStateAction<Task[]>>;
  customers: Customer[];
  staff: Staff[];
  userId: string;
  supabase: ReturnType<typeof createClient>;
  setError: (e: string | null) => void;
  quoteValues: Record<string, number>;
  openPipeline: () => void;
}) {
  const today = todayISO();
  const [who, setWho] = useState<"mine" | "all">("mine");
  const [range, setRange] = useState<"today" | "week">("today");
  const [logFor, setLogFor] = useState<Task | null>(null);
  const [moving, setMoving] = useState<string | null>(null);

  const leadById = new Map(leads.map((l) => [l.id, l]));
  const custById = new Map(customers.map((c) => [c.id, c]));
  const valueOf = (l: Lead) => (l.project_id && quoteValues[l.project_id] != null ? quoteValues[l.project_id] : Number(l.est_value) || 0);

  const until = range === "today" ? today : endOfWeek(today);
  const open = tasks
    .filter((t) => !t.done && (who === "all" || t.assigned_to === userId) && t.due_date <= until)
    .filter((t) => {
      // Follow-ups for enquiries that are already won or lost are no longer needed.
      const l = t.lead_id ? leadById.get(t.lead_id) : null;
      return !l || !["Won", "Lost"].includes(effectiveStage(l));
    })
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
  const overdue = open.filter((t) => t.due_date < today);
  const dueToday = open.filter((t) => t.due_date === today);
  const later = open.filter((t) => t.due_date > today);

  const openLeads = leads.filter((l) => !["Won", "Lost"].includes(effectiveStage(l)));
  const withTask = new Set(tasks.filter((t) => !t.done && t.lead_id).map((t) => t.lead_id as string));
  const noFollowUp = openLeads.filter((l) => ["Quote sent", "Following up"].includes(effectiveStage(l)) && !withTask.has(l.id));
  const quiet = customers
    .map((c) => ({ c, next: nextCheckin(c.checkin_every_days, c.last_contact_at, today) }))
    .filter((x) => x.next !== null && (x.next as string) <= today)
    .sort((a, b) => (a.c.last_contact_at || "").localeCompare(b.c.last_contact_at || ""))
    .slice(0, 6);

  async function moveDate(t: Task, date: string) {
    setError(null);
    const { error } = await supabase.from("crm_tasks").update({ due_date: date }).eq("id", t.id);
    if (error) return setError(error.message);
    setTasks((all) => all.map((x) => (x.id === t.id ? { ...x, due_date: date } : x)));
    setMoving(null);
  }

  async function addFollowUp(l: Lead) {
    setError(null);
    const { data, error } = await supabase
      .from("crm_tasks")
      .insert({ title: `Follow up — ${l.name}`, kind: "Call", due_date: defaultFollowUpDate(), assigned_to: l.owner_id || userId, lead_id: l.id, customer_id: l.customer_id, created_by: userId })
      .select(TASK_SELECT)
      .single();
    if (error) return setError(error.message);
    setTasks((all) => [...all, data as Task]);
  }

  const Row = ({ t, tone }: { t: Task; tone: "overdue" | "today" | "later" }) => {
    const l = t.lead_id ? leadById.get(t.lead_id) : undefined;
    const c = t.customer_id ? custById.get(t.customer_id) : undefined;
    const name = l?.name || t.customers?.name || c?.name || t.title;
    const phone = l?.phone || c?.contact_phone || null;
    const v = l ? valueOf(l) : 0;
    const detail = [
      l?.projects ? quoteLabel(l.projects as any) : l?.site_visits ? `Site visit SV${l.site_visits.visit_number}` : null,
      v > 0 ? money(v) : null,
      l?.suburb,
      l ? effectiveStage(l) : c ? "Repeat work check-in" : null,
      who === "all" ? staffName(staff, t.assigned_to).split(" ")[0] : null,
    ]
      .filter(Boolean)
      .join(" · ");
    const d = dueLabel(t.due_date, today);
    const href = l ? `/dashboard/crm/leads/${l.id}` : t.customer_id ? `/dashboard/crm/accounts/${t.customer_id}` : null;
    return (
      <div className="flex flex-wrap items-center gap-3 border-t border-[var(--border)] px-4 py-3 first:border-t-0">
        <div className="min-w-[240px] flex-1">
          {href ? (
            <Link href={href} className="text-[15px] font-semibold hover:underline">
              {name}
            </Link>
          ) : (
            <span className="text-[15px] font-semibold">{name}</span>
          )}
          <div className="mt-0.5 text-[13px] text-[var(--muted)]">{detail || t.title}</div>
          {t.note && <div className="mt-1 text-[13px] italic text-[#5f6062]">{t.note}</div>}
        </div>
        <span className={`text-[13px] ${tone === "overdue" ? "font-semibold text-[#b91c1c]" : "text-[var(--muted)]"}`}>{d.text}</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {phone && (
            <a href={`tel:${digits(phone)}`} className="rounded-lg bg-[#201f1c] px-3 py-1.5 text-sm font-medium text-white hover:bg-black">
              Call {phone}
            </a>
          )}
          <button onClick={() => setLogFor(t)} className={btn}>
            Log &amp; done
          </button>
          {moving === t.id ? (
            <input
              type="date"
              autoFocus
              aria-label={`New date for ${name}`}
              defaultValue={t.due_date}
              onChange={(e) => e.target.value && moveDate(t, e.target.value)}
              onBlur={() => setMoving(null)}
              className="rounded-lg border border-[var(--border)] px-2 py-1 text-sm"
            />
          ) : (
            <button onClick={() => setMoving(t.id)} className={btn}>
              Move date
            </button>
          )}
        </div>
      </div>
    );
  };

  const Section = ({ title, list, tone }: { title: string; list: Task[]; tone: "overdue" | "today" | "later" }) =>
    list.length === 0 ? null : (
      <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
        <div className={`px-4 py-2.5 text-xs font-bold uppercase tracking-wider ${tone === "overdue" ? "bg-[#fdf2f2] text-[#b91c1c]" : "text-[#5f6062]"}`}>
          {title} · {list.length}
        </div>
        <div className="border-t border-[var(--border)]">
          {list.map((t) => (
            <Row key={t.id} t={t} tone={tone} />
          ))}
        </div>
      </div>
    );

  return (
    <div className="mt-4 flex flex-wrap items-start gap-5">
      <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-4">
        <div className="flex flex-wrap gap-2">
          <button className={chip(who === "mine")} onClick={() => setWho("mine")}>
            My follow-ups
          </button>
          <button className={chip(who === "all")} onClick={() => setWho("all")}>
            Everyone
          </button>
          <span className="mx-1 h-5 w-px self-center bg-[var(--border)]" />
          <button className={chip(range === "today")} onClick={() => setRange("today")}>
            Due now
          </button>
          <button className={chip(range === "week")} onClick={() => setRange("week")}>
            This week
          </button>
        </div>

        <Section title="Overdue" list={overdue} tone="overdue" />
        <Section title="Today" list={dueToday} tone="today" />
        <Section title="Later this week" list={later} tone="later" />
        {open.length === 0 && (
          <div className="rounded-xl border border-dashed border-[var(--border)] px-4 py-10 text-center text-sm text-[var(--muted)]">
            Nothing to follow up {range === "today" ? "today" : "this week"}
            {who === "mine" ? " for you" : ""}. A follow-up is set automatically 5 working days after a quote is sent.
          </div>
        )}
      </div>

      <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-4">
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
          <div className="text-xs font-bold uppercase tracking-wider text-[#5f6062]">Pipeline</div>
          {OPEN_STAGES.map((s) => {
            const inStage = openLeads.filter((l) => effectiveStage(l) === s);
            const total = inStage.reduce((sum, l) => sum + valueOf(l), 0);
            return (
              <button key={s} onClick={openPipeline} className="flex w-full items-center justify-between gap-2 border-b border-[var(--border)] py-2.5 text-left text-sm last:border-b-0 hover:text-[#8a6614]">
                <span className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: STAGE_DOT[s] }} />
                  {s}
                </span>
                <span className="tabular-nums text-[var(--muted)]">
                  {inStage.length}
                  {total > 0 ? ` · ${short(total)}` : ""}
                </span>
              </button>
            );
          })}
          <button onClick={openPipeline} className="mt-2 text-sm font-semibold text-[#8a6614] hover:underline">
            Open the pipeline →
          </button>
        </div>

        {noFollowUp.length > 0 && (
          <div className="rounded-xl border border-[#f3d48a] bg-[#fffaf0] px-4 py-3.5">
            <div className="text-xs font-bold uppercase tracking-wider text-[#7a5a0f]">Quotes with no follow-up · {noFollowUp.length}</div>
            {noFollowUp.slice(0, 6).map((l) => (
              <div key={l.id} className="flex items-center justify-between gap-2 border-b border-[#f3e3b8] py-2 text-sm last:border-b-0">
                <Link href={`/dashboard/crm/leads/${l.id}`} className="min-w-0 truncate font-medium hover:underline">
                  {l.name}
                </Link>
                <button onClick={() => addFollowUp(l)} className="shrink-0 rounded-lg border border-[#f3d48a] bg-white px-2 py-1 text-xs hover:border-[#b1841f]">
                  + 5 days
                </button>
              </div>
            ))}
            {noFollowUp.length > 6 && <div className="mt-1 text-xs text-[#7a5a0f]">and {noFollowUp.length - 6} more in the pipeline</div>}
          </div>
        )}

        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
          <div className="text-xs font-bold uppercase tracking-wider text-[#5f6062]">Builders gone quiet</div>
          {quiet.length === 0 && <div className="py-2 text-sm text-[var(--muted)]">Nobody due a check-in. Set a check-in on a customer under Repeat work.</div>}
          {quiet.map(({ c }) => (
            <Link
              key={c.id}
              href={`/dashboard/crm/accounts/${c.id}`}
              className="flex items-center justify-between gap-2 border-b border-[var(--border)] py-2 text-sm last:border-b-0 hover:text-[#8a6614]"
            >
              <span className="min-w-0 truncate font-medium">{c.name}</span>
              <span className="shrink-0 text-xs text-[var(--muted)]">
                {c.last_contact_at ? `no contact ${Math.max(0, Math.round((Date.parse(today) - Date.parse(c.last_contact_at.slice(0, 10))) / 86400000))} days` : "never contacted"}
              </span>
            </Link>
          ))}
        </div>
      </div>

      {logFor && (
        <LogDoneBox
          task={logFor}
          lead={logFor.lead_id ? leadById.get(logFor.lead_id) || null : null}
          name={(logFor.lead_id && leadById.get(logFor.lead_id)?.name) || logFor.customers?.name || logFor.title}
          userId={userId}
          supabase={supabase}
          onClose={() => setLogFor(null)}
          onDone={(added, stageChange) => {
            const id = logFor.id;
            setTasks((all) => [...all.map((x) => (x.id === id ? { ...x, done: true } : x)), ...(added ? [added] : [])]);
            if (stageChange && logFor.lead_id) {
              const lid = logFor.lead_id;
              setLeads((all) => all.map((l) => (l.id === lid ? { ...l, stage: stageChange.stage, lost_reason: stageChange.reason } : l)));
              // Won / Lost closes the enquiry's other open auto follow-ups too.
              setTasks((all) => all.map((x) => (x.lead_id === lid && x.auto ? { ...x, done: true } : x)));
            }
            setLogFor(null);
          }}
        />
      )}
    </div>
  );
}

type Outcome = "spoke" | "noanswer" | "won" | "lost";

/** One box for "I made the call": what happened, and what comes next. */
function LogDoneBox({
  task,
  lead,
  name,
  userId,
  supabase,
  onClose,
  onDone,
}: {
  task: Task;
  lead: Lead | null;
  name: string;
  userId: string;
  supabase: ReturnType<typeof createClient>;
  onClose: () => void;
  onDone: (added: Task | null, stageChange: { stage: "Won" | "Lost"; reason: string | null } | null) => void;
}) {
  const today = todayISO();
  const [outcome, setOutcome] = useState<Outcome>("spoke");
  const [note, setNote] = useState("");
  const [next, setNext] = useState(defaultFollowUpDate(today));
  const [reason, setReason] = useState<string>(LOST_REASONS[0]);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const outcomes: [Outcome, string][] = [
    ["spoke", "Spoke to them"],
    ["noanswer", "No answer, try again in 2 days"],
    ...(lead
      ? ([
          ["won", "Accepted, mark Won"],
          ["lost", "Not going ahead, mark Lost"],
        ] as [Outcome, string][])
      : []),
  ];

  function pick(o: Outcome) {
    setOutcome(o);
    if (o === "noanswer") setNext(addBusinessDaysISO(today, 2));
    if (o === "spoke") setNext(defaultFollowUpDate(today));
  }

  async function save() {
    if (outcome === "spoke" && !note.trim()) return setErr("Add a short note about what they said.");
    setSaving(true);
    setErr(null);
    const text =
      outcome === "noanswer"
        ? `No answer.${note.trim() ? ` ${note.trim()}` : ""}`
        : outcome === "won"
        ? `Accepted.${note.trim() ? ` ${note.trim()}` : ""}`
        : outcome === "lost"
        ? `Not going ahead (${reason}).${note.trim() ? ` ${note.trim()}` : ""}`
        : note.trim();
    const e = await logActivity(supabase, { kind: "Call", note: text, lead_id: task.lead_id, customer_id: task.customer_id || lead?.customer_id || null }, userId);
    if (e) {
      setSaving(false);
      return setErr(e);
    }
    const { error: doneErr } = await supabase.from("crm_tasks").update({ done: true, done_at: new Date().toISOString(), done_by: userId }).eq("id", task.id);
    if (doneErr) {
      setSaving(false);
      return setErr(doneErr.message);
    }

    if ((outcome === "won" || outcome === "lost") && lead) {
      const stage = outcome === "won" ? "Won" : "Lost";
      const m = await moveStage(supabase, lead, effectiveStage(lead), stage, userId, outcome === "lost" ? reason : null);
      if (m) {
        setSaving(false);
        return setErr(`Logged, but the stage didn't change: ${m}`);
      }
      return onDone(null, { stage, reason: outcome === "lost" ? reason : null });
    }

    let added: Task | null = null;
    if (next) {
      const { data, error } = await supabase
        .from("crm_tasks")
        .insert({
          title: task.title,
          kind: task.kind,
          due_date: next,
          assigned_to: task.assigned_to,
          lead_id: task.lead_id,
          customer_id: task.customer_id,
          auto: task.auto,
          created_by: userId,
        })
        .select(TASK_SELECT)
        .single();
      if (error) {
        setSaving(false);
        return setErr(`Logged, but the next follow-up wasn't saved: ${error.message}`);
      }
      added = data as Task;
    }
    onDone(added, null);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md rounded-xl bg-[var(--surface)] p-5 shadow-xl">
        <h3 className="font-semibold">{name}</h3>
        <p className="mt-0.5 text-xs text-[var(--muted)]">{task.title}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {outcomes.map(([k, label]) => (
            <button key={k} onClick={() => pick(k)} className={chip(outcome === k)}>
              {label}
            </button>
          ))}
        </div>
        {outcome === "lost" && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {LOST_REASONS.map((r) => (
              <button key={r} onClick={() => setReason(r)} className={`rounded-lg border px-2.5 py-1 text-xs ${reason === r ? "border-[#201f1c] bg-[#201f1c] text-white" : "border-[var(--border)]"}`}>
                {r}
              </button>
            ))}
          </div>
        )}
        <label className="mt-3 flex flex-col gap-1 text-sm">
          Note {outcome !== "spoke" && <span className="text-xs text-[var(--muted)]">(optional)</span>}
          <textarea
            rows={2}
            autoFocus
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={outcome === "spoke" ? "What did they say?" : ""}
            className="rounded-lg border border-[var(--border)] px-3 py-2"
          />
        </label>
        {(outcome === "spoke" || outcome === "noanswer") && (
          <label className="mt-3 flex flex-col gap-1 text-sm">
            Next follow-up <span className="text-xs text-[var(--muted)]">(clear it for none)</span>
            <input type="date" value={next} onChange={(e) => setNext(e.target.value)} className="rounded-lg border border-[var(--border)] px-3 py-2" />
          </label>
        )}
        {err && <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">{err}</div>}
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onClose} className="px-3 py-2 text-sm text-[var(--muted)]">
            Cancel
          </button>
          <button onClick={save} disabled={saving} className="rounded-lg bg-[#201f1c] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
            {saving ? "Saving…" : outcome === "won" ? "Mark Won" : outcome === "lost" ? "Mark Lost" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
