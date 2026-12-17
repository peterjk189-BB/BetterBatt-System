"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { BUILD_STAGES, currentPosition, ui } from "@/lib/fieldSales";

const chip = (on: boolean) => `rounded-full border px-3.5 py-2 text-sm ${on ? "border-[#ea580c] bg-[#ea580c] text-white" : "border-[var(--border)] bg-[var(--surface)]"}`;

export default function Spotted({ repId, userId, prospects }: { repId: string; userId: string; prospects: { id: string; name: string }[] }) {
  const router = useRouter();
  const supabase = createClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(true);
  const [builder, setBuilder] = useState("");
  const [contact, setContact] = useState("");
  const [address, setAddress] = useState("");
  const [suburb, setSuburb] = useState("");
  const [stage, setStage] = useState("");
  const [lots, setLots] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    currentPosition().then((p) => {
      setPos(p);
      setLocating(false);
    });
  }, []);

  const match = prospects.find((p) => p.name.trim().toLowerCase() === builder.trim().toLowerCase());

  function pick(files: FileList | null) {
    const f = files?.[0];
    if (!f) return;
    setPhoto(f);
    setPreview(URL.createObjectURL(f));
  }

  async function save() {
    if (!builder.trim() && !photo) return setErr("Take a photo of the sign or type the builder's name.");
    if (!suburb.trim() && !pos) return setErr("Type the suburb (your location couldn't be found).");
    setBusy(true);
    setErr("");
    let prospectId = match?.id ?? null;
    if (!prospectId) {
      const { data, error } = await supabase
        .from("sales_prospects")
        .insert({
          name: builder.trim() || `Unknown builder, ${suburb.trim() || "spotted site"}`,
          stage: "Target",
          lead_source: "Spotted site sign",
          owner_id: repId,
          phone: contact.trim() || null,
          office_suburb: null,
          notes: notes.trim() || null,
          created_by: userId,
        })
        .select("id")
        .single();
      if (error || !data) {
        setBusy(false);
        return setErr(error?.message || "Couldn't save.");
      }
      prospectId = data.id;
    }
    let photoPath: string | null = null;
    if (photo) {
      photoPath = `field-sales/sites/${prospectId}/${Date.now()}.${(photo.name.split(".").pop() || "jpg").toLowerCase()}`;
      const { error } = await supabase.storage.from("attachments").upload(photoPath, photo, { contentType: photo.type || "image/jpeg" });
      if (error) photoPath = null;
    }
    const { error } = await supabase.from("sales_sites").insert({
      prospect_id: prospectId,
      address: address.trim() || null,
      suburb: suburb.trim() || null,
      lat: pos?.lat ?? null,
      lng: pos?.lng ?? null,
      lots: lots || null,
      build_stage: stage || null,
      sign_builder_name: builder.trim() || null,
      sign_contact: contact.trim() || null,
      photo_path: photoPath,
      notes: notes.trim() || null,
      created_by: userId,
    });
    setBusy(false);
    if (error) return setErr(error.message);
    router.push(`/dashboard/field-sales/today?rep=${repId}`);
  }

  return (
    <div className="mx-auto max-w-md">
      <div className="rounded-xl bg-[#16213a] p-4 text-white">
        <Link href={`/dashboard/field-sales/today?rep=${repId}`} className="text-sm text-[#cbd5e1]">
          ‹ Today
        </Link>
        <h1 className="mt-1 text-xl font-bold">Spotted a site</h1>
        <div className="text-sm text-[#cbd5e1]">Takes about 30 seconds. A new builder becomes a Target prospect.</div>
      </div>
      <div className="mt-4 flex flex-col gap-4">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="flex h-44 items-center justify-center overflow-hidden rounded-xl border border-dashed border-[var(--border)] bg-[var(--bb-grid)] text-sm text-[var(--muted)]"
        >
          {preview ? <img src={preview} alt="Site sign" className="h-full w-full object-cover" /> : "Take photo of the builder's sign"}
        </button>
        <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => pick(e.target.files)} />
        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm">
          <div className="font-semibold">{locating ? "Finding your location…" : pos ? "Location found" : "Location not available"}</div>
          <div className="text-xs text-[var(--muted)]">{pos ? "The site will be pinned where you are standing." : "Type the suburb below so it shows on the map."}</div>
        </div>
        <label>
          <span className={ui.label}>Builder name on sign</span>
          <input className={ui.input + " h-11"} list="spotted-builders" value={builder} onChange={(e) => setBuilder(e.target.value)} placeholder="Read from the sign" />
          <datalist id="spotted-builders">
            {prospects.map((p) => (
              <option key={p.id} value={p.name} />
            ))}
          </datalist>
          {match && <span className="mt-1 block text-xs text-[var(--bb-good)]">Already a prospect: this site is added to their record.</span>}
        </label>
        <label>
          <span className={ui.label}>Phone or website on sign</span>
          <input className={ui.input + " h-11"} value={contact} onChange={(e) => setContact(e.target.value)} placeholder="Optional" />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label>
            <span className={ui.label}>Street / lot</span>
            <input className={ui.input + " h-11"} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Optional" />
          </label>
          <label>
            <span className={ui.label}>Suburb</span>
            <input className={ui.input + " h-11"} value={suburb} onChange={(e) => setSuburb(e.target.value)} />
          </label>
        </div>
        <div>
          <span className={ui.label}>Build stage</span>
          <div className="flex flex-wrap gap-1.5">
            {BUILD_STAGES.map((s) => (
              <button type="button" key={s} className={chip(stage === s)} onClick={() => setStage(stage === s ? "" : s)}>
                {s}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className={ui.label}>How many lots are they building here?</span>
          <div className="flex flex-wrap gap-1.5">
            {["1", "2–5", "6+"].map((s) => (
              <button type="button" key={s} className={chip(lots === s)} onClick={() => setLots(lots === s ? "" : s)}>
                {s}
              </button>
            ))}
          </div>
        </div>
        <label>
          <span className={ui.label}>Notes</span>
          <input className={ui.input + " h-11"} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        {err && <p className="text-sm text-[var(--bb-bad)]">{err}</p>}
        <button className="h-14 rounded-xl bg-[#ea580c] text-lg font-semibold text-white disabled:opacity-50" onClick={save} disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}
