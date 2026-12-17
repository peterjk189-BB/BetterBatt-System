"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { BUILDER_TYPES, MISSED_REASONS, VISIT_TYPES, dayLabel, ui, type Visit } from "@/lib/fieldSales";

export type ProspectOption = { id: string; name: string; office_address: string | null; office_suburb: string | null; stage: string };

type Draft = {
  visit_date: string;
  start_time: string;
  duration_min: number;
  travel_min: number;
  prospect_id: string;
  place_label: string;
  address: string;
  suburb: string;
  visit_type: string;
  meeting_with: string;
  purpose: string;
};

/** Add or edit one planned stop. Used by Plan a week, This week and the map. */
export default function VisitForm({
  repId,
  userId,
  days,
  prospects,
  visit,
  defaults,
  onClose,
  onSaved,
}: {
  repId: string;
  userId: string;
  days: string[];
  prospects: ProspectOption[];
  visit?: Visit | null;
  defaults?: Partial<Draft>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const supabase = createClient();
  const [d, setD] = useState<Draft>({
    visit_date: visit?.visit_date ?? defaults?.visit_date ?? days[0],
    start_time: visit?.start_time?.slice(0, 5) ?? defaults?.start_time ?? "09:00",
    duration_min: visit?.duration_min ?? defaults?.duration_min ?? 60,
    travel_min: visit?.travel_min ?? defaults?.travel_min ?? 30,
    prospect_id: visit?.prospect_id ?? defaults?.prospect_id ?? "",
    place_label: visit?.place_label ?? defaults?.place_label ?? "",
    address: visit?.address ?? defaults?.address ?? "",
    suburb: visit?.suburb ?? defaults?.suburb ?? "",
    visit_type: visit?.visit_type ?? defaults?.visit_type ?? "Office meeting",
    meeting_with: visit?.meeting_with ?? defaults?.meeting_with ?? "",
    purpose: visit?.purpose ?? defaults?.purpose ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // "+ New builder": typed here, created as a prospect when the stop is saved.
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState("");
  const isNewBuilder = d.prospect_id === "__new__";
  const set = (k: keyof Draft, v: any) => setD((x) => ({ ...x, [k]: v }));

  function pickProspect(id: string) {
    if (id === "__new__") return setD((x) => ({ ...x, prospect_id: id }));
    const p = prospects.find((x) => x.id === id);
    setD((x) => ({
      ...x,
      prospect_id: id,
      address: !x.address && p?.office_address ? p.office_address : x.address,
      suburb: !x.suburb && p?.office_suburb ? p.office_suburb : x.suburb,
    }));
  }

  async function save() {
    if (isNewBuilder && !newName.trim()) return setErr("Type the new builder's name.");
    if (!d.prospect_id && !d.place_label.trim()) return setErr("Pick a builder, or type where you're going (e.g. New estate, Mickleham).");
    setBusy(true);
    setErr("");
    let prospectId = isNewBuilder ? "" : d.prospect_id;
    if (isNewBuilder) {
      // Use the existing prospect if one already has this name.
      const same = prospects.find((p) => p.name.trim().toLowerCase() === newName.trim().toLowerCase());
      if (same) prospectId = same.id;
      else {
        const { data, error } = await supabase
          .from("sales_prospects")
          .insert({
            name: newName.trim(),
            stage: "Target",
            builder_type: newType || null,
            owner_id: repId,
            office_address: d.visit_type === "Office meeting" ? d.address.trim() || null : null,
            office_suburb: d.suburb.trim() || null,
            lead_source: d.visit_type === "Display home" ? "Display home" : d.visit_type === "Cold call / new estate" ? "Cold call" : null,
            created_by: userId,
          })
          .select("id")
          .single();
        if (error || !data) {
          setBusy(false);
          return setErr(error?.message || "Couldn't add the builder.");
        }
        prospectId = data.id;
      }
    }
    const row = {
      rep_id: repId,
      visit_date: d.visit_date,
      start_time: d.start_time || null,
      duration_min: Number(d.duration_min) || 0,
      travel_min: Number(d.travel_min) || 0,
      prospect_id: prospectId || null,
      place_label: prospectId ? null : d.place_label.trim() || null,
      address: d.address.trim() || null,
      suburb: d.suburb.trim() || null,
      visit_type: d.visit_type,
      meeting_with: d.meeting_with.trim() || null,
      purpose: d.purpose.trim() || null,
    };
    const { error } = visit
      ? await supabase.from("sales_visits").update(row).eq("id", visit.id)
      : await supabase.from("sales_visits").insert({ ...row, created_by: userId });
    setBusy(false);
    if (error) return setErr(error.message);
    onSaved();
  }

  async function remove() {
    if (!visit || !confirm("Remove this stop from the plan?")) return;
    setBusy(true);
    const { error } = await supabase.from("sales_visits").delete().eq("id", visit.id);
    setBusy(false);
    if (error) return setErr(error.message);
    onSaved();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4" onClick={onClose}>
      <div className="mt-10 w-full max-w-lg rounded-xl bg-[var(--surface)] p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold">{visit ? "Edit stop" : "Add a stop"}</h2>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <label>
            <span className={ui.label}>Day</span>
            <select className={ui.input} value={d.visit_date} onChange={(e) => set("visit_date", e.target.value)}>
              {(days.includes(d.visit_date) ? days : [d.visit_date, ...days]).map((x) => (
                <option key={x} value={x}>
                  {dayLabel(x)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className={ui.label}>Start time</span>
            <input type="time" className={ui.input} value={d.start_time} onChange={(e) => set("start_time", e.target.value)} />
          </label>
          <label className="col-span-2">
            <span className={ui.label}>Builder</span>
            <select className={ui.input} value={d.prospect_id} onChange={(e) => pickProspect(e.target.value)}>
              <option value="">Unknown yet (cold call)</option>
              <option value="__new__">+ New builder…</option>
              {prospects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.stage}
                </option>
              ))}
            </select>
          </label>
          {isNewBuilder && (
            <>
              <label>
                <span className={ui.label}>New builder&apos;s name</span>
                <input className={ui.input} autoFocus placeholder="Builder name" value={newName} onChange={(e) => setNewName(e.target.value)} />
              </label>
              <label>
                <span className={ui.label}>Builder type (if known)</span>
                <select className={ui.input} value={newType} onChange={(e) => setNewType(e.target.value)}>
                  <option value="">Not known yet</option>
                  {BUILDER_TYPES.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              <p className="col-span-2 -mt-1 text-xs text-[var(--muted)]">Saved as a new prospect (Target) for this rep. Add the rest of their details on Prospects later.</p>
            </>
          )}
          {!d.prospect_id && (
            <label className="col-span-2">
              <span className={ui.label}>Where (when the builder isn&apos;t known)</span>
              <input className={ui.input} placeholder="New estate, Mickleham" value={d.place_label} onChange={(e) => set("place_label", e.target.value)} />
            </label>
          )}
          <label>
            <span className={ui.label}>Visit type</span>
            <select className={ui.input} value={d.visit_type} onChange={(e) => set("visit_type", e.target.value)}>
              {VISIT_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label>
            <span className={ui.label}>Meeting with (if known)</span>
            <input className={ui.input} placeholder="Name · Estimator" value={d.meeting_with} onChange={(e) => set("meeting_with", e.target.value)} />
          </label>
          <label>
            <span className={ui.label}>Address</span>
            <input className={ui.input} value={d.address} onChange={(e) => set("address", e.target.value)} />
          </label>
          <label>
            <span className={ui.label}>Suburb</span>
            <input className={ui.input} value={d.suburb} onChange={(e) => set("suburb", e.target.value)} />
          </label>
          <label className="col-span-2">
            <span className={ui.label}>Purpose</span>
            <textarea className={ui.input} rows={2} placeholder="Introduce supply and install, leave price list" value={d.purpose} onChange={(e) => set("purpose", e.target.value)} />
          </label>
          <label>
            <span className={ui.label}>Time at the stop (min)</span>
            <input type="number" min={0} step={15} className={ui.input} value={d.duration_min} onChange={(e) => set("duration_min", e.target.value)} />
          </label>
          <label>
            <span className={ui.label}>Travel to it (min)</span>
            <input type="number" min={0} step={5} className={ui.input} value={d.travel_min} onChange={(e) => set("travel_min", e.target.value)} />
          </label>
        </div>
        {err && <p className="mt-3 text-sm text-[var(--bb-bad)]">{err}</p>}
        <div className="mt-5 flex flex-wrap justify-between gap-2">
          <div>
            {visit && (
              <button className={ui.btn + " text-[var(--bb-bad)]"} onClick={remove} disabled={busy}>
                Remove stop
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button className={ui.btn} onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button className={ui.btnPrimary} onClick={save} disabled={busy}>
              {busy ? "Saving…" : visit ? "Save stop" : "Add to plan"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Ask why a planned stop didn't happen. */
export function MissedDialog({ visit, onClose, onSaved }: { visit: Visit; onClose: () => void; onSaved: () => void }) {
  const supabase = createClient();
  const [reason, setReason] = useState<string>(MISSED_REASONS[0]);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    const { error } = await supabase.from("sales_visits").update({ status: "Missed", missed_reason: reason }).eq("id", visit.id);
    setBusy(false);
    if (error) return alert(error.message);
    onSaved();
  }
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="mt-24 w-full max-w-sm rounded-xl bg-[var(--surface)] p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold">Mark as missed</h2>
        <label className="mt-3 block">
          <span className={ui.label}>Reason</span>
          <select className={ui.input} value={reason} onChange={(e) => setReason(e.target.value)}>
            {MISSED_REASONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        <div className="mt-4 flex justify-end gap-2">
          <button className={ui.btn} onClick={onClose}>
            Cancel
          </button>
          <button className={ui.btnPrimary} onClick={save} disabled={busy}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
