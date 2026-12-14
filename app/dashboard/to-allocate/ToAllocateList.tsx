"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { logAudit } from "@/lib/audit";
import { AMBER_DAYS, HOLD_REASONS, RED_DAYS, addDaysISO, isHeld } from "@/lib/toAllocate";
import { refreshBadges } from "../useBadges";

export type AllocRow = {
  id: string;
  label: string;
  customerId: string | null;
  customer: string;
  customerPo: string | null;
  site: string;
  supplyOnly: boolean;
  jobType: string;
  value: number;
  m2: number;
  accepted: string;
  waiting: number;
  holdUntil: string | null;
  holdReason: string | null;
  holdNote: string | null;
};

type View = "ready" | "hold";
type TypeFilter = "all" | "install" | "supply";

const money = (n: number) => n.toLocaleString("en-AU", { style: "currency", currency: "AUD" });
const dmy = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "—");
const pill = (active: boolean) =>
  `rounded-full border px-3.5 py-1.5 text-sm font-medium ${
    active ? "border-[#201f1c] bg-[#201f1c] text-white" : "border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:border-accent hover:text-[var(--text)]"
  }`;
const btnPrimary = "rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 whitespace-nowrap";
const btnSupply = "rounded-lg bg-[#0f766e] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 whitespace-nowrap";
const btnPlain = "rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:border-accent disabled:opacity-50 whitespace-nowrap";

function WaitChip({ days }: { days: number }) {
  const cls =
    days > RED_DAYS ? "bg-[#fde2e1] text-[#b3261e]" : days > AMBER_DAYS ? "bg-[#fdf0d3] text-[#8a5a0b]" : "bg-[#eceae4] text-[#4a4842]";
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${cls}`}>{days === 1 ? "1 day" : `${days} days`}</span>;
}

export default function ToAllocateList({ rows: initialRows, today, holdReady, userId }: { rows: AllocRow[]; today: string; holdReady: boolean; userId: string }) {
  const router = useRouter();
  const supabase = createClient();
  const [rows, setRows] = useState(initialRows);
  const [view, setView] = useState<View>("ready");
  const [type, setType] = useState<TypeFilter>("all");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [holding, setHolding] = useState<AllocRow | null>(null);

  const ready = rows.filter((r) => !isHeld({ alloc_hold_until: r.holdUntil }, today));
  const held = rows.filter((r) => isHeld({ alloc_hold_until: r.holdUntil }, today));

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (view === "ready" ? ready : held)
      .filter((r) => (type === "all" ? true : type === "supply" ? r.supplyOnly : !r.supplyOnly))
      .filter((r) => !q || [r.label, r.customer, r.site, r.customerPo || ""].some((s) => s.toLowerCase().includes(q)))
      .sort((a, b) => (view === "ready" ? b.waiting - a.waiting : String(a.holdUntil).localeCompare(String(b.holdUntil))));
  }, [rows, view, type, search, today]); // eslint-disable-line react-hooks/exhaustive-deps

  const readyValue = ready.reduce((a, r) => a + r.value, 0);
  const readyM2 = ready.reduce((a, r) => a + r.m2, 0);
  const overdue = ready.filter((r) => r.waiting > AMBER_DAYS);
  const oldest = [...ready].sort((a, b) => b.waiting - a.waiting)[0];
  const nextBack = held.map((r) => r.holdUntil!).sort()[0] ?? null;

  function done() {
    refreshBadges();
    router.refresh();
  }

  async function openPickingSlip(r: AllocRow) {
    setBusy(r.id);
    try {
      const res = await fetch("/api/quotes/supply-order", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project_id: r.id }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.work_order_id) {
        alert(j.error || "Couldn't open the picking slip.");
        return;
      }
      refreshBadges();
      router.push(`/dashboard/work-orders/${j.work_order_id}/picking-slip`);
    } finally {
      setBusy(null);
    }
  }

  async function setReadyNow(r: AllocRow) {
    setBusy(r.id);
    const { error } = await supabase.from("projects").update({ alloc_hold_until: null, alloc_hold_reason: null, alloc_hold_note: null }).eq("id", r.id);
    setBusy(null);
    if (error) return alert(error.message);
    setRows((prev) => prev.map((x) => (x.id === r.id ? { ...x, holdUntil: null, holdReason: null, holdNote: null } : x)));
    logAudit(supabase as any, { eventType: "update", entityType: "quote", entityId: r.id, entityLabel: r.label, details: "To allocate: taken off hold" });
    done();
  }

  async function notNeeded(r: AllocRow) {
    if (!confirm(`Take ${r.label} off the To allocate list for good?\n\nUse this for jobs already done outside the system. The quote itself isn't changed.`)) return;
    setBusy(r.id);
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase
      .from("projects")
      .update({ alloc_dismissed_at: new Date().toISOString(), alloc_dismissed_by: auth?.user?.email ?? null })
      .eq("id", r.id);
    setBusy(null);
    if (error) return alert(error.message);
    setRows((prev) => prev.filter((x) => x.id !== r.id));
    logAudit(supabase as any, { eventType: "update", entityType: "quote", entityId: r.id, entityLabel: r.label, details: "To allocate: marked Not needed" });
    done();
  }

  return (
    <div className="mt-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Ready to allocate" value={String(ready.length)} sub={`${money(readyValue)} ex GST`} />
        <Tile
          label={`Waiting over ${AMBER_DAYS} days`}
          value={String(overdue.length)}
          sub={oldest && oldest.waiting > AMBER_DAYS ? `Oldest ${oldest.waiting} days (${oldest.label})` : "Nothing overdue"}
          warn={overdue.length > 0}
        />
        <Tile label="On hold" value={String(held.length)} sub={nextBack ? `Next back ${dmy(nextBack)}` : "None on hold"} />
        <Tile label="Ready m² to book" value={`${readyM2.toLocaleString("en-AU")} m²`} sub="Stock items only" />
      </div>

      <div className="mt-5 flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button type="button" className={pill(view === "ready")} onClick={() => setView("ready")}>
            Ready now ({ready.length})
          </button>
          <button type="button" className={pill(view === "hold")} onClick={() => setView("hold")}>
            On hold ({held.length})
          </button>
          <span className="mx-1 w-px self-stretch bg-[var(--border)]" aria-hidden="true" />
          <button type="button" className={pill(type === "all")} onClick={() => setType("all")}>
            All types
          </button>
          <button type="button" className={pill(type === "install")} onClick={() => setType("install")}>
            Install
          </button>
          <button type="button" className={pill(type === "supply")} onClick={() => setType("supply")}>
            Supply only
          </button>
        </div>
        <label className="flex flex-col gap-1 text-xs text-[var(--muted)]">
          Search
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Quote, customer, address or PO"
            className="w-64 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]"
          />
        </label>
      </div>

      <div className="mt-4 overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]">
        {shown.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-[var(--muted)]">
            {view === "ready" ? "Nothing waiting. Every accepted quote has a work order or picking slip." : "Nothing on hold."}
          </p>
        ) : view === "ready" ? (
          <table className="w-full min-w-[1020px] text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-left text-xs text-[var(--muted)]">
                <th className="px-3 py-2.5 font-medium">Quote</th>
                <th className="px-3 py-2.5 font-medium">Customer</th>
                <th className="px-3 py-2.5 font-medium">Site address</th>
                <th className="px-3 py-2.5 font-medium">Type</th>
                <th className="px-3 py-2.5 text-right font-medium">Value ex GST</th>
                <th className="px-3 py-2.5 text-right font-medium">m²</th>
                <th className="px-3 py-2.5 font-medium">Accepted</th>
                <th className="px-3 py-2.5 font-medium">Waiting</th>
                <th className="px-3 py-2.5 font-medium">Action</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className="border-b border-[var(--border)] last:border-b-0">
                  <td className="px-3 py-2.5 align-middle">
                    <Link href={`/dashboard/quotes/${r.id}`} className="font-semibold text-accent hover:underline">
                      {r.label}
                    </Link>
                    {r.customerPo && <div className="text-xs text-[var(--muted)]">PO {r.customerPo}</div>}
                  </td>
                  <td className="px-3 py-2.5">{r.customer}</td>
                  <td className="px-3 py-2.5">{r.site}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{r.supplyOnly ? "Supply only" : "Install"}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{money(r.value)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{r.m2.toLocaleString("en-AU")}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{dmy(r.accepted)}</td>
                  <td className="px-3 py-2.5">
                    <WaitChip days={r.waiting} />
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {r.supplyOnly ? (
                        <button type="button" className={btnSupply} disabled={busy === r.id} onClick={() => openPickingSlip(r)}>
                          {busy === r.id ? "Opening…" : "Create picking slip"}
                        </button>
                      ) : (
                        <Link href={`/dashboard/work-orders/new?project_id=${r.id}`} className={btnPrimary}>
                          Create work order
                        </Link>
                      )}
                      {holdReady && (
                        <>
                          <button type="button" className={btnPlain} disabled={busy === r.id} onClick={() => setHolding(r)}>
                            Hold
                          </button>
                          <button
                            type="button"
                            className="px-1 text-xs text-[var(--muted)] underline-offset-2 hover:text-[var(--text)] hover:underline disabled:opacity-50"
                            disabled={busy === r.id}
                            onClick={() => notNeeded(r)}
                          >
                            Not needed
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-[var(--border)] font-semibold">
                <td className="px-3 py-2.5" colSpan={4}>
                  {shown.length} {shown.length === 1 ? "quote" : "quotes"}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">{money(shown.reduce((a, r) => a + r.value, 0))}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{shown.reduce((a, r) => a + r.m2, 0).toLocaleString("en-AU")}</td>
                <td colSpan={3} />
              </tr>
            </tfoot>
          </table>
        ) : (
          <table className="w-full min-w-[1020px] text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-left text-xs text-[var(--muted)]">
                <th className="px-3 py-2.5 font-medium">Quote</th>
                <th className="px-3 py-2.5 font-medium">Customer</th>
                <th className="px-3 py-2.5 font-medium">Site address</th>
                <th className="px-3 py-2.5 font-medium">Reason / note</th>
                <th className="px-3 py-2.5 font-medium">Back on</th>
                <th className="px-3 py-2.5 font-medium">Action</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className="border-b border-[var(--border)] last:border-b-0">
                  <td className="px-3 py-2.5">
                    <Link href={`/dashboard/quotes/${r.id}`} className="font-semibold text-accent hover:underline">
                      {r.label}
                    </Link>
                    <div className="text-xs text-[var(--muted)]">{r.supplyOnly ? "Supply only" : "Install"} · {money(r.value)}</div>
                  </td>
                  <td className="px-3 py-2.5">{r.customer}</td>
                  <td className="px-3 py-2.5">{r.site}</td>
                  <td className="px-3 py-2.5">
                    <div>{r.holdReason || "—"}</div>
                    {r.holdNote && <div className="text-xs text-[var(--muted)]">{r.holdNote}</div>}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{dmy(r.holdUntil)}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" className={btnPlain} disabled={busy === r.id} onClick={() => setReadyNow(r)}>
                        Ready now
                      </button>
                      <button type="button" className={btnPlain} disabled={busy === r.id} onClick={() => setHolding(r)}>
                        Change date
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {view === "ready" && held.length > 0 && (
        <p className="mt-2 text-xs text-[var(--muted)]">
          {held.length} on hold {held.length === 1 ? "isn't" : "aren't"} counted in the red number. Each one comes back to Ready now on its date.
        </p>
      )}

      {holding && (
        <HoldDialog
          row={holding}
          today={today}
          onClose={() => setHolding(null)}
          onSaved={(patch) => {
            setRows((prev) => prev.map((x) => (x.id === holding.id ? { ...x, ...patch } : x)));
            setHolding(null);
            done();
          }}
          userId={userId}
        />
      )}
    </div>
  );
}

function Tile({ label, value, sub, warn }: { label: string; value: string; sub: string; warn?: boolean }) {
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="text-xs text-[var(--muted)]">{label}</div>
      <div className={`mt-1 text-2xl font-bold ${warn ? "text-[var(--bb-bad)]" : ""}`}>{value}</div>
      <div className="mt-0.5 text-xs text-[var(--muted)]">{sub}</div>
    </div>
  );
}

function HoldDialog({
  row,
  today,
  onClose,
  onSaved,
  userId,
}: {
  row: AllocRow;
  today: string;
  onClose: () => void;
  onSaved: (patch: Partial<AllocRow>) => void;
  userId: string;
}) {
  const supabase = createClient();
  const quick = [
    { label: "1 week", date: addDaysISO(today, 7) },
    { label: "2 weeks", date: addDaysISO(today, 14) },
    { label: "1 month", date: addDaysISO(today, 30) },
  ];
  const startReason = row.holdReason && (HOLD_REASONS as readonly string[]).includes(row.holdReason) ? row.holdReason : row.holdReason ? "Other" : HOLD_REASONS[0];
  const [reason, setReason] = useState<string>(startReason);
  const [other, setOther] = useState(row.holdReason && startReason === "Other" ? row.holdReason : "");
  const [date, setDate] = useState(row.holdUntil && row.holdUntil > today ? row.holdUntil : quick[1].date);
  const [note, setNote] = useState(row.holdNote || "");
  const [task, setTask] = useState(true);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    if (!date || date <= today) return setErr("Pick a date after today.");
    const finalReason = reason === "Other" ? other.trim() || "Other" : reason;
    setSaving(true);
    setErr(null);
    const patch = { alloc_hold_until: date, alloc_hold_reason: finalReason, alloc_hold_note: note.trim() || null };
    const { error } = await supabase.from("projects").update(patch).eq("id", row.id);
    if (error) {
      setSaving(false);
      return setErr(/alloc_/.test(error.message) ? "Not saved: run 0127_to_allocate.sql in Supabase first." : error.message);
    }
    if (task) {
      const { error: tErr } = await supabase.from("crm_tasks").insert({
        title: `Allocate ${row.label} — ${row.customer}`,
        kind: "Call",
        due_date: date,
        note: [finalReason, note.trim()].filter(Boolean).join(". ") || null,
        assigned_to: userId,
        customer_id: row.customerId,
        created_by: userId,
      });
      if (tErr) alert(`On hold saved, but the CRM follow-up wasn't added: ${tErr.message}`);
    }
    logAudit(supabase as any, {
      eventType: "update",
      entityType: "quote",
      entityId: row.id,
      entityLabel: row.label,
      details: `To allocate: on hold until ${dmy(date)} (${finalReason})`,
    });
    setSaving(false);
    onSaved({ holdUntil: date, holdReason: finalReason, holdNote: patch.alloc_hold_note });
  }

  const field = "rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm";
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 pt-[10vh]" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="hold-title"
        className="w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="hold-title" className="text-lg font-bold">
          Put {row.label} on hold
        </h2>
        <p className="mt-0.5 text-sm text-[var(--muted)]">
          {row.customer} · {row.site}
        </p>

        <label className="mt-4 flex flex-col gap-1 text-sm font-semibold">
          Reason
          <select className={`${field} font-normal`} value={reason} onChange={(e) => setReason(e.target.value)}>
            {HOLD_REASONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        {reason === "Other" && (
          <input className={`${field} mt-2 w-full`} placeholder="What are we waiting for?" value={other} onChange={(e) => setOther(e.target.value)} aria-label="Other reason" />
        )}

        <div className="mt-4 text-sm font-semibold">Back on the list</div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {quick.map((q) => (
            <button key={q.label} type="button" className={pill(date === q.date)} onClick={() => setDate(q.date)}>
              {q.label}
            </button>
          ))}
          <input type="date" className={field} value={date} min={addDaysISO(today, 1)} onChange={(e) => setDate(e.target.value)} aria-label="Back on date" />
        </div>

        <label className="mt-4 flex flex-col gap-1 text-sm font-semibold">
          Note (optional)
          <textarea className={`${field} font-normal`} rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Site super to call when frame inspection is booked" />
        </label>

        <label className="mt-3 flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4" checked={task} onChange={(e) => setTask(e.target.checked)} />
          Add a CRM follow-up task for me on that date
        </label>

        {err && <p className="mt-3 text-sm text-[var(--bb-bad)]">{err}</p>}

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={saving} onClick={save}>
            {saving ? "Saving…" : "Put on hold"}
          </button>
        </div>
      </div>
    </div>
  );
}
