"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  LEFT_ITEMS,
  MISSED_REASONS,
  OUTCOMES,
  PROSPECT_STAGES,
  addDays,
  currentPosition,
  dmy,
  fmtHours,
  hhmm,
  onSiteMinutes,
  ui,
  visitPlace,
  visitTitle,
  type Visit,
} from "@/lib/fieldSales";
import { todayAU } from "@/lib/dates";
import { StatusPill } from "../../Shared";

type Contact = { id: string; name: string; role: string | null };

const chip = (on: boolean) => `rounded-full border px-3 py-2 text-sm ${on ? "border-accent bg-accent text-white" : "border-[var(--border)] bg-[var(--surface)]"}`;

/** Phone-first screen for one stop: check in, then check out with the outcome. Also works on a desktop to record a visit after the fact. */
export default function VisitScreen({ visit, contacts, prospect, userId }: { visit: Visit; contacts: Contact[]; prospect: { id: string; name: string; stage: string; owner_id: string | null } | null; userId: string }) {
  const router = useRouter();
  const supabase = createClient();
  const [v, setV] = useState(visit);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [meetingWith, setMeetingWith] = useState(visit.meeting_with ?? "");
  const [outcome, setOutcome] = useState(visit.outcome ?? "");
  const [notes, setNotes] = useState(visit.outcome_notes ?? "");
  const [left, setLeft] = useState<string[]>(visit.left_items ?? []);
  const [stage, setStage] = useState(visit.stage_after ?? prospect?.stage ?? "");
  const [nextStep, setNextStep] = useState("");
  const [nextDate, setNextDate] = useState(addDays(todayAU(), 3));
  const [newBuilder, setNewBuilder] = useState("");
  const [minutes, setMinutes] = useState(String(visit.duration_min || 60));
  const [photos, setPhotos] = useState<string[]>(visit.photo_paths ?? []);
  const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({});
  const [missed, setMissed] = useState<string>(MISSED_REASONS[0]);
  const fileRef = useRef<HTMLInputElement>(null);

  const checkedIn = !!v.checkin_at && !v.checkout_at && v.status === "Planned";
  useEffect(() => {
    if (!checkedIn) return;
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, [checkedIn]);

  useEffect(() => {
    const missing = photos.filter((p) => !photoUrls[p]);
    if (!missing.length) return;
    supabase.storage
      .from("attachments")
      .createSignedUrls(missing, 3600)
      .then(({ data }) => {
        const next: Record<string, string> = {};
        for (const s of data ?? []) if (s.path && s.signedUrl) next[s.path] = s.signedUrl;
        setPhotoUrls((u) => ({ ...u, ...next }));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photos]);

  async function update(fields: Partial<Visit>) {
    const { data, error } = await supabase.from("sales_visits").update(fields).eq("id", v.id).select("*, sales_prospects(name, stage, builder_type)").single();
    if (error) {
      alert(error.message);
      return false;
    }
    setV(data as Visit);
    return true;
  }

  async function checkIn() {
    setBusy(true);
    const pos = await currentPosition();
    await update({ checkin_at: new Date().toISOString(), checkin_lat: pos?.lat ?? null, checkin_lng: pos?.lng ?? null } as any);
    setBusy(false);
  }

  async function uploadPhotos(list: FileList | null) {
    const files = Array.from(list ?? []).filter((f) => f.type.startsWith("image/") || /\.(heic|heif|jpe?g|png|webp)$/i.test(f.name));
    if (!files.length) return;
    setBusy(true);
    const added: string[] = [];
    for (const f of files) {
      const path = `field-sales/${v.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${(f.name.split(".").pop() || "jpg").toLowerCase()}`;
      const { error } = await supabase.storage.from("attachments").upload(path, f, { contentType: f.type || "image/jpeg" });
      if (error) {
        alert(error.message);
        continue;
      }
      added.push(path);
    }
    if (added.length) {
      const all = [...photos, ...added];
      setPhotos(all);
      await update({ photo_paths: all } as any);
    }
    setBusy(false);
  }

  /** Check out (or record after the fact) and save the outcome. */
  async function finish(afterTheFact: boolean) {
    if (!outcome) return alert("Pick how it went.");
    setBusy(true);
    let prospectId = v.prospect_id;
    // A cold call that found a builder: create them as a prospect.
    if (!prospectId && newBuilder.trim()) {
      const { data, error } = await supabase
        .from("sales_prospects")
        .insert({ name: newBuilder.trim(), stage: "Contacted", lead_source: "Cold call", owner_id: v.rep_id, office_suburb: v.suburb, created_by: userId })
        .select("id")
        .single();
      if (error) {
        setBusy(false);
        return alert(error.message);
      }
      prospectId = data.id;
    }
    const pos = afterTheFact ? null : await currentPosition();
    const fields: any = {
      status: "Done",
      prospect_id: prospectId,
      meeting_with: meetingWith.trim() || null,
      outcome,
      outcome_notes: notes.trim() || null,
      left_items: left,
      stage_after: stage || null,
    };
    if (afterTheFact) fields.duration_min = Number(minutes) || v.duration_min;
    else {
      fields.checkout_at = new Date().toISOString();
      fields.checkout_lat = pos?.lat ?? null;
      fields.checkout_lng = pos?.lng ?? null;
    }
    const ok = await update(fields);
    if (!ok) return setBusy(false);
    if (prospectId) {
      const pUpdate: any = {};
      if (stage && stage !== prospect?.stage) pUpdate.stage = stage;
      if (nextStep.trim()) {
        pUpdate.next_action = nextStep.trim();
        pUpdate.next_action_date = nextDate || null;
      }
      if (Object.keys(pUpdate).length) await supabase.from("sales_prospects").update(pUpdate).eq("id", prospectId);
    }
    if (nextStep.trim() && nextDate) {
      const name = prospect?.name || newBuilder.trim() || v.place_label || "";
      await supabase.from("crm_tasks").insert({
        title: `${nextStep.trim()}${name ? ` · ${name}` : ""}`,
        kind: "Visit",
        due_date: nextDate,
        assigned_to: v.rep_id,
        prospect_id: prospectId,
        note: notes.trim() || null,
        created_by: userId,
      });
    }
    setBusy(false);
    router.push(`/dashboard/field-sales/today?rep=${v.rep_id}`);
  }

  async function markMissed() {
    setBusy(true);
    await update({ status: "Missed", missed_reason: missed } as any);
    setBusy(false);
  }

  const sinceIn = v.checkin_at ? Math.max(0, Math.round((now - new Date(v.checkin_at).getTime()) / 60000)) : 0;
  const directions = visitPlace(v) ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(visitPlace(v) + ", VIC")}` : null;
  const editable = v.status === "Planned" || v.status === "Done";

  return (
    <div className="mx-auto max-w-md">
      <div className="rounded-xl bg-[#16213a] p-4 text-white">
        <Link href={`/dashboard/field-sales/today?rep=${v.rep_id}`} className="text-sm text-[#cbd5e1]">
          ‹ Today
        </Link>
        <h1 className="mt-1 text-xl font-bold">{visitTitle(v)}</h1>
        <div className="text-sm text-[#cbd5e1]">
          {dmy(v.visit_date)} {hhmm(v.start_time)} · {v.visit_type}
          {visitPlace(v) ? ` · ${visitPlace(v)}` : ""}
        </div>
        {v.purpose && <div className="mt-1 text-sm text-[#cbd5e1]">{v.purpose}</div>}
        {checkedIn && (
          <div className="mt-3 flex justify-between rounded-lg bg-[#14532d] px-3 py-2 text-sm">
            <span>Checked in {new Date(v.checkin_at!).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" })}</span>
            <span className="font-semibold">{fmtHours(sinceIn)} on site</span>
          </div>
        )}
        {v.status !== "Planned" && (
          <div className="mt-3">
            <StatusPill status={v.status} extra={v.status === "Done" ? `${fmtHours(onSiteMinutes(v))} on site` : v.missed_reason ?? undefined} />
          </div>
        )}
      </div>

      {v.status === "Planned" && !v.checkin_at && (
        <div className="mt-4 flex flex-col gap-2">
          <button className="h-14 rounded-xl bg-accent text-lg font-semibold text-white disabled:opacity-50" onClick={checkIn} disabled={busy}>
            {busy ? "Checking in…" : "Check in"}
          </button>
          {directions && (
            <a className={ui.btn + " py-3 text-center"} href={directions} target="_blank" rel="noreferrer">
              Directions
            </a>
          )}
          <p className="text-center text-xs text-[var(--muted)]">Check in and out records the time and where you are, only at this stop.</p>
          <details className="mt-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-sm">
            <summary className="cursor-pointer font-medium">Didn&apos;t happen?</summary>
            <div className="mt-2 flex gap-2">
              <select className={ui.input} value={missed} onChange={(e) => setMissed(e.target.value)} aria-label="Reason">
                {MISSED_REASONS.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
              <button className={ui.btn} onClick={markMissed} disabled={busy}>
                Mark missed
              </button>
            </div>
          </details>
        </div>
      )}

      {editable && (
        <form className="mt-4 flex flex-col gap-4" onSubmit={(e) => e.preventDefault()}>
          {!v.prospect_id && (
            <label>
              <span className={ui.label}>Builder you met (creates a prospect)</span>
              <input className={ui.input + " h-11"} placeholder="Builder name" value={newBuilder} onChange={(e) => setNewBuilder(e.target.value)} />
            </label>
          )}
          <label>
            <span className={ui.label}>Who did you see?</span>
            <input className={ui.input + " h-11"} list="visit-contacts" placeholder="Name · role" value={meetingWith} onChange={(e) => setMeetingWith(e.target.value)} />
            <datalist id="visit-contacts">
              {contacts.map((c) => (
                <option key={c.id} value={`${c.name}${c.role ? ` · ${c.role}` : ""}`} />
              ))}
            </datalist>
          </label>
          <div>
            <span className={ui.label}>How did it go?</span>
            <div className="flex flex-wrap gap-1.5">
              {OUTCOMES.map((o) => (
                <button type="button" key={o} className={chip(outcome === o)} onClick={() => setOutcome(o)}>
                  {o}
                </button>
              ))}
            </div>
          </div>
          {(v.prospect_id || newBuilder.trim()) && (
            <label>
              <span className={ui.label}>Move builder to</span>
              <select className={ui.input + " h-11"} value={stage} onChange={(e) => setStage(e.target.value)}>
                <option value="">No change</option>
                {PROSPECT_STAGES.filter((s) => s !== "Lost").map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          )}
          <label>
            <span className={ui.label}>Notes</span>
            <textarea className={ui.input} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Next 4 lots frame stage in Feb. Will send plans to quotes@." />
          </label>
          <div>
            <span className={ui.label}>Left with them</span>
            <div className="flex flex-wrap gap-1.5">
              {LEFT_ITEMS.map((o) => (
                <button type="button" key={o} className={chip(left.includes(o))} onClick={() => setLeft((l) => (l.includes(o) ? l.filter((x) => x !== o) : [...l, o]))}>
                  {o}
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className={ui.label}>Photos</span>
            <div className="flex flex-wrap gap-2">
              {photos.map((p) => (
                <a key={p} href={photoUrls[p]} target="_blank" rel="noreferrer" className="h-16 w-16 overflow-hidden rounded-lg bg-[var(--bb-grid)]">
                  {photoUrls[p] && <img src={photoUrls[p]} alt="Visit photo" className="h-full w-full object-cover" />}
                </a>
              ))}
              <button type="button" className="h-16 w-16 rounded-lg border border-dashed border-[var(--border)] text-2xl text-[var(--muted)]" onClick={() => fileRef.current?.click()} aria-label="Add photo">
                +
              </button>
              <input ref={fileRef} type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => uploadPhotos(e.target.files)} />
            </div>
          </div>
          {v.status === "Planned" && (
            <div className="grid grid-cols-2 gap-2">
              <label>
                <span className={ui.label}>Next step</span>
                <input className={ui.input + " h-11"} placeholder="Chase plans" value={nextStep} onChange={(e) => setNextStep(e.target.value)} />
              </label>
              <label>
                <span className={ui.label}>When</span>
                <input type="date" className={ui.input + " h-11"} value={nextDate} onChange={(e) => setNextDate(e.target.value)} />
              </label>
            </div>
          )}
          {v.status === "Planned" && v.checkin_at && (
            <button className="h-14 rounded-xl bg-accent text-lg font-semibold text-white disabled:opacity-50" onClick={() => finish(false)} disabled={busy}>
              {busy ? "Saving…" : "Check out and save"}
            </button>
          )}
          {v.status === "Planned" && !v.checkin_at && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
              <div className="text-sm font-medium">Recording it afterwards?</div>
              <div className="mt-2 flex items-end gap-2">
                <label className="flex-1">
                  <span className={ui.label}>Minutes on site</span>
                  <input type="number" min={0} step={5} className={ui.input} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
                </label>
                <button className={ui.btnPrimary} onClick={() => finish(true)} disabled={busy}>
                  Save as done
                </button>
              </div>
            </div>
          )}
          {v.status === "Done" && (
            <button
              className={ui.btnPrimary + " py-3"}
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await update({ meeting_with: meetingWith.trim() || null, outcome: outcome || null, outcome_notes: notes.trim() || null, left_items: left } as any);
                setBusy(false);
                router.refresh();
              }}
            >
              Save changes
            </button>
          )}
          {v.status === "Planned" && nextStep.trim() && <p className="text-center text-xs text-[var(--muted)]">The next step is added to the CRM &ldquo;My day&rdquo;.</p>}
        </form>
      )}
    </div>
  );
}
