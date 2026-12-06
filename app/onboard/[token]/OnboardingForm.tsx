"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { parseAgreement } from "@/lib/subAgreement";
import {
  ACKNOWLEDGEMENTS,
  BUSINESS_STRUCTURES,
  EQUIPMENT,
  MIN_PL_COVER,
  SERVICE_AREAS,
  TICKETS,
  WORK_TYPES,
  type CrewMember,
  type TradeReference,
} from "@/lib/onboarding";

type Uploaded = { kind: string; path: string; name: string };

const STEPS = ["Welcome", "You & your business", "Licences & tickets", "Insurance", "Work profile", "Banking", "Invoicing", "Agree & sign"];

const input = "mt-1 w-full rounded-lg border border-[var(--border)] bg-white px-3 py-2.5 text-base";
const label = "block text-sm font-medium";

function Field({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className={label}>{title}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-[var(--muted)]">{hint}</span>}
    </label>
  );
}

// Shrinks phone photos before upload (a 12MP photo is 4-8MB; 1800px JPEG is ~400KB).
async function shrink(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob: Blob | null = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
    return blob || file;
  } catch {
    return file; // e.g. browser can't decode it - send as is
  }
}

function UploadSlot({
  token,
  kind,
  title,
  hint,
  required,
  multiple,
  files,
  onChange,
}: {
  token: string;
  kind: string;
  title: string;
  hint?: string;
  required?: boolean;
  multiple?: boolean;
  files: Uploaded[];
  onChange: (next: Uploaded[]) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const mine = files.filter((f) => f.kind === kind);

  async function pick(list: FileList | null) {
    if (!list || list.length === 0) return;
    setBusy(true);
    setErr("");
    try {
      const added: Uploaded[] = [];
      for (const file of Array.from(list)) {
        if (file.size > 25 * 1024 * 1024) throw new Error("That file is too large (max 25MB).");
        const body = await shrink(file);
        const isImg = body.type.startsWith("image/");
        const filename = isImg ? file.name.replace(/\.[^.]+$/, "") + ".jpg" : file.name;
        const res = await fetch("/api/onboarding/upload-url", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, kind, filename }),
        });
        const j = await res.json();
        if (!res.ok) throw new Error(j.error || "Upload failed");
        const { error } = await createClient()
          .storage.from("attachments")
          .uploadToSignedUrl(j.path, j.token, body, { contentType: isImg ? "image/jpeg" : body.type || "application/pdf" });
        if (error) throw new Error(error.message);
        added.push({ kind, path: j.path, name: file.name });
      }
      // single-file slots replace the previous upload
      onChange(multiple ? [...files, ...added] : [...files.filter((f) => f.kind !== kind), ...added]);
    } catch (e: any) {
      setErr(e?.message || "Upload failed - please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-[var(--border)] bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">
            {title} {required && <span className="text-red-600">*</span>}
          </p>
          {hint && <p className="mt-0.5 text-xs text-[var(--muted)]">{hint}</p>}
        </div>
        {mine.length > 0 && !multiple && <span className="shrink-0 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">Uploaded</span>}
      </div>
      {mine.length > 0 && (
        <ul className="mt-2 space-y-1">
          {mine.map((f) => (
            <li key={f.path} className="flex items-center justify-between gap-2 text-sm">
              <span className="truncate text-green-800">✓ {f.name}</span>
              <button type="button" onClick={() => onChange(files.filter((x) => x.path !== f.path))} className="shrink-0 text-xs text-red-700 underline">
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <label className="mt-3 block">
        <span className="flex w-full cursor-pointer items-center justify-center rounded-lg border border-dashed border-[var(--border)] bg-[#f7f6f3] px-3 py-3 text-sm font-medium text-accent">
          {busy ? "Uploading..." : mine.length && !multiple ? "Replace photo / file" : multiple && mine.length ? "Add another" : "Take photo or choose file"}
        </span>
        <input
          type="file"
          accept="image/*,application/pdf"
          multiple={multiple}
          disabled={busy}
          className="hidden"
          onChange={(e) => {
            pick(e.target.files);
            e.target.value = "";
          }}
        />
      </label>
      {err && <p className="mt-2 text-sm text-red-700">{err}</p>}
    </div>
  );
}

function SignaturePad({ onChange }: { onChange: (png: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const c = ref.current!;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.clientWidth * ratio;
    c.height = c.clientHeight * ratio;
    const ctx = c.getContext("2d")!;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111418";
  }, []);

  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  function down(e: React.PointerEvent) {
    e.preventDefault();
    ref.current!.setPointerCapture(e.pointerId);
    drawing.current = true;
    last.current = pos(e);
  }
  function move(e: React.PointerEvent) {
    if (!drawing.current || !last.current) return;
    const p = pos(e);
    const ctx = ref.current!.getContext("2d")!;
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
  }
  function up() {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
    onChange(ref.current!.toDataURL("image/png"));
  }
  function clear() {
    const c = ref.current!;
    c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    onChange(null);
  }

  return (
    <div>
      <canvas
        ref={ref}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        style={{ touchAction: "none" }}
        className="h-40 w-full rounded-lg border border-[var(--border)] bg-white"
      />
      <div className="mt-1 flex items-center justify-between text-xs text-[var(--muted)]">
        <span>Sign with your finger in the box</span>
        <button type="button" onClick={clear} className="underline">
          Clear
        </button>
      </div>
    </div>
  );
}


function Chips({ options, value, onChange, single }: { options: readonly string[]; value: string[]; onChange: (v: string[]) => void; single?: boolean }) {
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {options.map((o) => {
        const on = value.includes(o);
        return (
          <button
            key={o}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(single ? [o] : on ? value.filter((x) => x !== o) : [...value, o])}
            className={`rounded-full border px-3.5 py-2 text-sm ${on ? "border-accent bg-accent font-semibold text-white" : "border-[var(--border)] bg-white"}`}
          >
            {o}
          </button>
        );
      })}
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border border-[var(--border)] bg-white p-4">
      <div>
        <h2 className="text-base font-bold">{title}</h2>
        {hint && <p className="mt-0.5 text-xs text-[var(--muted)]">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

type TicketInput = { number: string; issued: string; expiry: string };

const blankRef = (): TradeReference => ({ company: "", contact: "", phone: "" });
const blankCrew = (): CrewMember => ({ name: "", phone: "", whitecard_number: "" });
const digits = (s: string) => s.replace(/\D/g, "");
const today = () => new Date().toISOString().slice(0, 10);

export default function OnboardingForm({
  token,
  agreement,
  prefill,
}: {
  token: string;
  agreement: string;
  prefill: { name: string; email: string; phone: string };
}) {
  const [step, setStep] = useState(0);
  const [f, setF] = useState({
    contact_name: prefill.name,
    date_of_birth: "",
    emergency_contact: "",
    company_name: "",
    trading_name: "",
    business_structure: "",
    acn: "",
    abn: "",
    gst_registered: true,
    address: "",
    postcode: "",
    phone: prefill.phone,
    email: prefill.email,
    whitecard_number: "",
    whitecard_state: "VIC",
    insurance_insurer: "",
    insurance_policy: "",
    insurance_cover: "",
    insurance_expiry: "",
    workers_comp_insurer: "",
    workers_comp_policy: "",
    workers_comp_expiry: "",
    vehicle_rego: "",
    years_experience: "",
    available_from: "",
    bank_account_name: "",
    bank_bsb: "",
    bank_account_number: "",
    invoicing_opt_in: false,
  });
  const [employs, setEmploys] = useState<boolean | null>(null);
  const [tickets, setTickets] = useState<Record<string, TicketInput>>({});
  const [workTypes, setWorkTypes] = useState<string[]>([]);
  const [areas, setAreas] = useState<string[]>([]);
  const [equipment, setEquipment] = useState<string[]>([]);
  const [crew, setCrew] = useState<CrewMember[]>([]);
  const [refs, setRefs] = useState<TradeReference[]>([blankRef(), blankRef()]);
  const [acks, setAcks] = useState<Record<string, boolean>>({});
  const [files, setFiles] = useState<Uploaded[]>([]);
  const [signedName, setSignedName] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [signature, setSignature] = useState<string | null>(null);
  const [abnInfo, setAbnInfo] = useState<{ busy?: boolean; text?: string; ok?: boolean } | null>(null);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [restored, setRestored] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const loaded = useRef(false);
  const draftKey = `bb-onboard-${token}`;

  // Save & come back later: progress is kept on this phone/browser (uploads are already on the server).
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(draftKey);
      if (raw) {
        const d = JSON.parse(raw);
        if (d.f) setF((cur) => ({ ...cur, ...d.f }));
        if (typeof d.employs === "boolean") setEmploys(d.employs);
        if (d.tickets) setTickets(d.tickets);
        if (Array.isArray(d.workTypes)) setWorkTypes(d.workTypes);
        if (Array.isArray(d.areas)) setAreas(d.areas);
        if (Array.isArray(d.equipment)) setEquipment(d.equipment);
        if (Array.isArray(d.crew)) setCrew(d.crew);
        if (Array.isArray(d.refs) && d.refs.length) setRefs(d.refs);
        if (Array.isArray(d.files)) setFiles(d.files);
        if (typeof d.step === "number" && d.step > 0 && d.step < STEPS.length) {
          setStep(Math.min(d.step, STEPS.length - 2));
          setRestored(true);
        }
      }
    } catch {
      /* storage blocked or corrupt draft - start fresh */
    }
    loaded.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!loaded.current || done) return;
    try {
      window.localStorage.setItem(draftKey, JSON.stringify({ step, f, employs, tickets, workTypes, areas, equipment, crew, refs, files }));
    } catch {
      /* ignore */
    }
  }, [draftKey, done, step, f, employs, tickets, workTypes, areas, equipment, crew, refs, files]);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const has = (k: string) => files.some((x) => x.kind === k);
  const tk = (key: string): TicketInput => tickets[key] || { number: "", issued: "", expiry: "" };
  const setTk = (key: string, field: keyof TicketInput, v: string) => setTickets({ ...tickets, [key]: { ...tk(key), [field]: v } });

  async function lookupAbn() {
    setAbnInfo({ busy: true });
    try {
      const res = await fetch("/api/onboarding/abn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, abn: f.abn }),
      });
      const j = await res.json();
      if (!res.ok) return setAbnInfo({ text: j.error || "Lookup failed" });
      if (!j.available) return setAbnInfo({ text: "Lookup isn't available right now - just fill in your details below." });
      if (!j.found) return setAbnInfo({ text: j.message || "We couldn't find that ABN - please check it." });
      const tradingName = j.businessNames?.[0] || "";
      setAbnInfo({
        ok: true,
        text: `${j.entityName} · ${j.entityType} · ${j.status}${j.gstFrom ? ` · GST registered from ${new Date(j.gstFrom).toLocaleDateString("en-AU")}` : " · Not registered for GST"}`,
      });
      const structure = /individual|sole/i.test(j.entityType)
        ? "Sole trader"
        : /company/i.test(j.entityType)
          ? "Company"
          : /partnership/i.test(j.entityType)
            ? "Partnership"
            : /trust/i.test(j.entityType)
              ? "Trust"
              : f.business_structure;
      setF((cur) => ({
        ...cur,
        company_name: cur.company_name || j.entityName || "",
        trading_name: cur.trading_name || tradingName,
        gst_registered: !!j.gstFrom,
        acn: cur.acn || j.acn || "",
        business_structure: cur.business_structure || structure,
      }));
    } catch {
      setAbnInfo({ text: "Lookup isn't available right now - just fill in your details below." });
    }
  }

  function validate(s: number): string {
    if (s === 1) {
      if (!f.contact_name.trim()) return "Please enter your full name.";
      if (!f.date_of_birth) return "Please enter your date of birth.";
      if (!f.phone.trim()) return "Please enter your mobile number.";
      if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) return "Please enter a valid email address.";
      if (!f.address.trim()) return "Please enter your address.";
      if (!f.emergency_contact.trim()) return "Please enter an emergency contact name and phone number.";
      if (digits(f.abn).length !== 11) return "Please enter your 11-digit ABN.";
      if (!f.business_structure) return "Please choose your business structure.";
      if (!f.company_name.trim()) return "Please enter your business name.";
      if (f.business_structure === "Company" && digits(f.acn).length !== 9) return "Please enter your 9-digit ACN.";
    }
    if (s === 2) {
      if (!has("licence_front")) return "Please upload the front of your driver's licence.";
      if (!has("whitecard")) return "Please upload a photo of your White Card.";
      if (!f.whitecard_number.trim()) return "Please enter your White Card number.";
      for (const t of TICKETS) {
        if (t.required && !has(t.kind)) return `Please upload your ${t.label.toLowerCase()} ticket.`;
        if (has(t.kind) && t.expires && !tk(t.key).expiry) return `Please enter the expiry date for ${t.label}.`;
        if (has(t.kind) && t.key === "eec" && !tk(t.key).number.trim()) return "Please enter your EEC certification number.";
      }
    }
    if (s === 3) {
      if (!has("insurance")) return "Please upload your public liability certificate of currency.";
      if (!f.insurance_insurer.trim() || !f.insurance_policy.trim()) return "Please enter the public liability insurer and policy number.";
      if (!(Number(digits(f.insurance_cover)) >= MIN_PL_COVER)) return `Public liability cover must be at least $${MIN_PL_COVER.toLocaleString("en-AU")}.`;
      if (!f.insurance_expiry || f.insurance_expiry < today()) return "Please enter a public liability expiry date in the future.";
      if (employs === null) return "Please tell us whether you employ anyone.";
      if (!has("workers_comp")) return employs ? "Please upload your WorkCover certificate of currency." : "Please upload your personal accident & illness certificate.";
      if (!f.workers_comp_insurer.trim()) return employs ? "Please enter your WorkCover insurer." : "Please enter your accident & illness insurer.";
      if (!f.workers_comp_expiry || f.workers_comp_expiry < today()) return "Please enter a future expiry date for that cover.";
    }
    if (s === 4) {
      if (!workTypes.length) return "Please choose at least one type of work you install.";
      if (!areas.length) return "Please choose at least one area you'll work in.";
      if (!digits(f.years_experience)) return "Please enter how many years you've been installing.";
      if (!f.available_from) return "Please enter when you can start.";
      for (const c of crew) {
        if (c.name.trim() && !c.whitecard_number.trim()) return `Please enter the White Card number for ${c.name.trim()}.`;
      }
      if (refs.filter((r) => r.company.trim() && r.phone.trim()).length < 2) return "Please give two trade references, each with a company and phone number.";
    }
    if (s === 5) {
      if (!f.bank_account_name.trim()) return "Please enter the account name.";
      if (digits(f.bank_bsb).length !== 6) return "BSB must be 6 digits.";
      if (digits(f.bank_account_number).length < 5) return "Please enter your account number.";
    }
    if (s === 7) {
      if (!agreed) return "Please tick the box to agree to the working agreement.";
      for (const a of ACKNOWLEDGEMENTS) if (!acks[a.key]) return `Please read and tick: ${a.title}.`;
      if (!signedName.trim()) return "Please type your full name to sign.";
      if (!signature) return "Please sign in the signature box.";
    }
    return "";
  }

  function go(n: number) {
    setStep(n);
    setError("");
    setRestored(false);
    if (n !== 7) setSignature(null); // the signature pad is rebuilt when you come back
    setTimeout(() => top.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
  }

  function next() {
    const msg = validate(step);
    if (msg) return setError(msg);
    go(step + 1);
  }

  async function submit() {
    for (let s = 1; s < STEPS.length; s++) {
      const msg = validate(s);
      if (msg) {
        if (s !== step) go(s);
        return setTimeout(() => setError(msg), 0);
      }
    }
    setSubmitting(true);
    setError("");
    const now = new Date().toISOString();
    const data = {
      ...f,
      employs_workers: employs,
      tickets: TICKETS.filter((t) => has(t.kind)).map((t) => ({ type: t.label, ...tk(t.key) })),
      work_types: workTypes,
      service_areas: areas,
      equipment,
      crew: crew.filter((c) => c.name.trim()),
      references: refs.filter((r) => r.company.trim()),
      acknowledgements: Object.fromEntries(ACKNOWLEDGEMENTS.map((a) => [a.key, now])),
    };
    try {
      const res = await fetch("/api/onboarding/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, data, files, signed_name: signedName, agreed, signature }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Something went wrong");
      try {
        window.localStorage.removeItem(draftKey);
      } catch {
        /* ignore */
      }
      setDone(true);
      window.scrollTo({ top: 0 });
    } catch (e: any) {
      setError(e?.message || "Something went wrong - please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-5 text-center">
        <img src="/logo.png" alt="Better Batt Insulation" className="mb-6 h-12" />
        <h1 className="text-xl font-bold">Thanks, you're all done</h1>
        <p className="mt-2 text-sm text-[var(--muted)]">
          We've received your details and signed agreement, and emailed you a copy. We'll check your documents and call you to book a site induction.
        </p>
      </main>
    );
  }

  const ticketSlot = (t: (typeof TICKETS)[number]) => (
    <div key={t.key} className="space-y-2">
      <UploadSlot token={token} kind={t.kind} title={t.label} required={t.required} hint={t.hint} files={files} onChange={setFiles} />
      {has(t.kind) && (
        <div className="grid grid-cols-2 gap-3 px-1">
          {t.key === "eec" && (
            <Field title="Certification no. *">
              <input className={input} value={tk(t.key).number} onChange={(e) => setTk(t.key, "number", e.target.value)} />
            </Field>
          )}
          <Field title="Date completed">
            <input className={input} type="date" value={tk(t.key).issued} onChange={(e) => setTk(t.key, "issued", e.target.value)} />
          </Field>
          {t.expires && (
            <Field title="Expiry *">
              <input className={input} type="date" value={tk(t.key).expiry} onChange={(e) => setTk(t.key, "expiry", e.target.value)} />
            </Field>
          )}
        </div>
      )}
    </div>
  );

  return (
    <main className="mx-auto max-w-lg px-4 pb-16 pt-5">
      <div ref={top} />
      <img src="/logo.png" alt="Better Batt Insulation" className="h-10" />
      <h1 className="mt-4 text-xl font-bold">Subcontractor onboarding</h1>

      {step > 0 && (
        <>
          <div className="mt-4 flex gap-1.5">
            {STEPS.slice(1).map((s, i) => (
              <div key={s} className={`h-1.5 flex-1 rounded-full ${i + 1 <= step ? "bg-accent" : "bg-[#e3e0d8]"}`} />
            ))}
          </div>
          <p className="mt-2 text-xs font-medium uppercase tracking-wide text-[var(--muted)]">
            Step {step} of {STEPS.length - 1} · {STEPS[step]}
          </p>
        </>
      )}
      {restored && <p className="mt-3 rounded-lg bg-[#e8f1fd] p-3 text-sm">Welcome back - we've kept what you'd filled in on this phone.</p>}

      <div className="mt-4 space-y-4">
        {step === 0 && (
          <>
            <p className="text-sm">
              G'day{prefill.name ? ` ${prefill.name.split(" ")[0]}` : ""}. Fill this in once and we'll have everything we need to book you on jobs. It takes about 20 minutes on your phone,
              and your progress is saved on this phone if you need to stop and come back.
            </p>
            <Section title="Have these handy" hint="A clear phone photo of each is fine.">
              <ul className="space-y-2 text-sm">
                {[
                  ["ABN", "and ACN if you're a company"],
                  ["Driver's licence", "front and back (photo ID)"],
                  ["White Card", "construction induction card"],
                  ["Working at heights ticket", "plus any others: EEC Certified Insulation Installer, first aid, asbestos awareness"],
                  ["Public liability certificate of currency", `minimum $${(MIN_PL_COVER / 1_000_000).toLocaleString("en-AU")} million cover`],
                  ["WorkCover certificate", "if you employ anyone - otherwise your personal accident & illness cover"],
                  ["Bank details", "BSB and account number"],
                  ["Two trade references", "builders or contractors you've worked for"],
                  ["Your crew's White Card numbers", "if anyone works with you"],
                ].map(([t, d]) => (
                  <li key={t} className="flex gap-2.5">
                    <span className="mt-0.5 text-accent">✓</span>
                    <span>
                      <strong>{t}</strong> <span className="text-[var(--muted)]">- {d}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
            <p className="text-xs text-[var(--muted)]">Your documents are stored securely and only used to assess and manage your work with Better Batt Insulation.</p>
          </>
        )}

        {step === 1 && (
          <>
            <Section title="About you">
              <Field title="Full legal name *"><input className={input} value={f.contact_name} onChange={set("contact_name")} autoComplete="name" /></Field>
              <Field title="Date of birth *"><input className={input} type="date" value={f.date_of_birth} onChange={set("date_of_birth")} autoComplete="bday" /></Field>
              <Field title="Mobile *"><input className={input} type="tel" value={f.phone} onChange={set("phone")} autoComplete="tel" /></Field>
              <Field title="Email *"><input className={input} type="email" value={f.email} onChange={set("email")} autoComplete="email" /></Field>
              <Field title="Address *"><input className={input} value={f.address} onChange={set("address")} autoComplete="street-address" /></Field>
              <Field title="Postcode"><input className={input} inputMode="numeric" value={f.postcode} onChange={set("postcode")} autoComplete="postal-code" /></Field>
              <Field title="Emergency contact *" hint="Name and phone number"><input className={input} value={f.emergency_contact} onChange={set("emergency_contact")} placeholder="e.g. Sam Smith, 0400 000 000" /></Field>
            </Section>
            <Section title="Your business">
              <Field title="ABN *">
                <div className="mt-1 flex gap-2">
                  <input className={input.replace("mt-1 ", "") + " min-w-0 flex-1"} inputMode="numeric" value={f.abn} onChange={set("abn")} placeholder="11 digits" />
                  <button type="button" onClick={lookupAbn} disabled={abnInfo?.busy || digits(f.abn).length !== 11} className="shrink-0 rounded-lg bg-[#1f2328] px-4 text-sm font-semibold text-white disabled:opacity-40">
                    {abnInfo?.busy ? "..." : "Look up"}
                  </button>
                </div>
              </Field>
              {abnInfo?.text && (
                <p className={`rounded-lg p-3 text-sm ${abnInfo.ok ? "bg-green-50 text-green-900" : "bg-[#f2f0ec] text-[var(--muted)]"}`}>
                  {abnInfo.ok ? "✓ Found on the ABN Register: " : ""}
                  {abnInfo.text}
                </p>
              )}
              <div>
                <span className={label}>Business structure *</span>
                <Chips single options={BUSINESS_STRUCTURES} value={f.business_structure ? [f.business_structure] : []} onChange={(v) => setF({ ...f, business_structure: v[0] || "" })} />
              </div>
              <Field title="Business name *" hint="Your company name, or your own name if you're a sole trader"><input className={input} value={f.company_name} onChange={set("company_name")} autoComplete="organization" /></Field>
              <Field title="Trading name" hint="If different"><input className={input} value={f.trading_name} onChange={set("trading_name")} /></Field>
              {f.business_structure === "Company" && (
                <Field title="ACN *"><input className={input} inputMode="numeric" value={f.acn} onChange={set("acn")} placeholder="9 digits" /></Field>
              )}
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={f.gst_registered} onChange={(e) => setF({ ...f, gst_registered: e.target.checked })} className="h-5 w-5" />
                Registered for GST
              </label>
            </Section>
          </>
        )}

        {step === 2 && (
          <>
            <p className="text-sm text-[var(--muted)]">Snap a photo of each card. We'll remind you before anything expires.</p>
            <UploadSlot token={token} kind="licence_front" title="Driver's licence - front" required hint="Photo ID. Make sure all text is clear. Passport accepted if you don't drive." files={files} onChange={setFiles} />
            <UploadSlot token={token} kind="licence_back" title="Driver's licence - back" files={files} onChange={setFiles} />
            <UploadSlot token={token} kind="whitecard" title="White Card (construction induction)" required files={files} onChange={setFiles} />
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <Field title="White Card number *"><input className={input} value={f.whitecard_number} onChange={set("whitecard_number")} /></Field>
              </div>
              <Field title="State">
                <select className={input} value={f.whitecard_state} onChange={set("whitecard_state")}>
                  {["VIC", "NSW", "QLD", "SA", "WA", "TAS", "ACT", "NT"].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </Field>
            </div>
            {TICKETS.map(ticketSlot)}
            <UploadSlot token={token} kind="ticket" title="Other tickets or licences" hint="E.g. EWP yellow card, forklift, electrical. Optional." multiple files={files} onChange={setFiles} />
          </>
        )}

        {step === 3 && (
          <>
            <Section title="Public liability *" hint={`Minimum cover $${MIN_PL_COVER.toLocaleString("en-AU")}. Ask your broker for a certificate of currency.`}>
              <UploadSlot token={token} kind="insurance" title="Certificate of currency" required hint="Photo or PDF from your insurer." files={files} onChange={setFiles} />
              <Field title="Insurer *"><input className={input} value={f.insurance_insurer} onChange={set("insurance_insurer")} /></Field>
              <Field title="Policy number *"><input className={input} value={f.insurance_policy} onChange={set("insurance_policy")} /></Field>
              <Field title="Cover amount ($) *" hint="E.g. 20000000"><input className={input} inputMode="numeric" value={f.insurance_cover} onChange={set("insurance_cover")} /></Field>
              <Field title="Expiry date *"><input className={input} type="date" value={f.insurance_expiry} onChange={set("insurance_expiry")} /></Field>
            </Section>

            <Section title="Do you employ anyone? *" hint="Including offsiders, apprentices, or yourself as a paid director of your own company.">
              <div className="flex gap-2">
                {[
                  [true, "Yes"],
                  [false, "No, just me"],
                ].map(([v, t]) => (
                  <button
                    key={String(v)}
                    type="button"
                    aria-pressed={employs === v}
                    onClick={() => setEmploys(v as boolean)}
                    className={`flex-1 rounded-lg border py-3 text-sm ${employs === v ? "border-accent bg-accent font-semibold text-white" : "border-[var(--border)] bg-white"}`}
                  >
                    {t as string}
                  </button>
                ))}
              </div>
              {employs !== null && (
                <>
                  <p className="text-sm">
                    {employs ? (
                      <>
                        <strong>WorkCover (WorkSafe Victoria).</strong> Upload your WorkCover certificate of currency showing your workers are covered.
                      </>
                    ) : (
                      <>
                        <strong>Personal accident &amp; illness.</strong> Sole traders generally can't claim WorkCover for themselves, so we ask for your own injury cover (personal
                        accident &amp; illness or income protection).
                      </>
                    )}
                  </p>
                  <UploadSlot token={token} kind="workers_comp" title={employs ? "WorkCover certificate of currency" : "Accident & illness certificate"} required files={files} onChange={setFiles} />
                  <Field title="Insurer *"><input className={input} value={f.workers_comp_insurer} onChange={set("workers_comp_insurer")} /></Field>
                  <Field title="Policy number"><input className={input} value={f.workers_comp_policy} onChange={set("workers_comp_policy")} /></Field>
                  <Field title="Expiry date *"><input className={input} type="date" value={f.workers_comp_expiry} onChange={set("workers_comp_expiry")} /></Field>
                </>
              )}
            </Section>

            <Section title="Vehicle" hint="Optional: the ute or van you'll bring to site.">
              <Field title="Rego"><input className={input} value={f.vehicle_rego} onChange={set("vehicle_rego")} /></Field>
              <UploadSlot token={token} kind="vehicle" title="Rego or insurance certificate" files={files} onChange={setFiles} />
            </Section>
          </>
        )}

        {step === 4 && (
          <>
            <Section title="What do you install? *">
              <Chips options={WORK_TYPES} value={workTypes} onChange={setWorkTypes} />
            </Section>
            <Section title="Where will you work? *">
              <Chips options={SERVICE_AREAS} value={areas} onChange={setAreas} />
            </Section>
            <Section title="Your own gear">
              <Chips options={EQUIPMENT} value={equipment} onChange={setEquipment} />
            </Section>
            <div className="grid grid-cols-2 gap-3">
              <Field title="Years installing *"><input className={input} inputMode="numeric" value={f.years_experience} onChange={set("years_experience")} /></Field>
              <Field title="Can start from *"><input className={input} type="date" value={f.available_from} onChange={set("available_from")} /></Field>
            </div>
            <Section title="Your crew" hint="Anyone who'll work on site with you. Each person needs their own White Card.">
              {crew.map((c, i) => (
                <div key={i} className="space-y-2 rounded-lg bg-[#f7f6f3] p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold">Crew member {i + 1}</span>
                    <button type="button" onClick={() => setCrew(crew.filter((_, j) => j !== i))} className="text-xs text-red-700 underline">
                      Remove
                    </button>
                  </div>
                  <Field title="Name"><input className={input} value={c.name} onChange={(e) => setCrew(crew.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /></Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field title="Mobile"><input className={input} type="tel" value={c.phone} onChange={(e) => setCrew(crew.map((x, j) => (j === i ? { ...x, phone: e.target.value } : x)))} /></Field>
                    <Field title="White Card no."><input className={input} value={c.whitecard_number} onChange={(e) => setCrew(crew.map((x, j) => (j === i ? { ...x, whitecard_number: e.target.value } : x)))} /></Field>
                  </div>
                </div>
              ))}
              <button type="button" onClick={() => setCrew([...crew, blankCrew()])} className="w-full rounded-lg border border-dashed border-[var(--border)] py-3 text-sm font-medium text-accent">
                + Add crew member
              </button>
            </Section>
            <Section title="Two trade references *" hint="Builders or contractors you've installed for. We may call them.">
              {refs.map((r, i) => (
                <div key={i} className="space-y-2 rounded-lg bg-[#f7f6f3] p-3">
                  <span className="text-sm font-semibold">Reference {i + 1}</span>
                  <Field title="Company *"><input className={input} value={r.company} onChange={(e) => setRefs(refs.map((x, j) => (j === i ? { ...x, company: e.target.value } : x)))} /></Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field title="Contact name"><input className={input} value={r.contact} onChange={(e) => setRefs(refs.map((x, j) => (j === i ? { ...x, contact: e.target.value } : x)))} /></Field>
                    <Field title="Phone *"><input className={input} type="tel" value={r.phone} onChange={(e) => setRefs(refs.map((x, j) => (j === i ? { ...x, phone: e.target.value } : x)))} /></Field>
                  </div>
                </div>
              ))}
            </Section>
          </>
        )}

        {step === 5 && (
          <>
            <p className="rounded-lg bg-[#f2f0ec] p-3 text-xs text-[var(--muted)]">Used only to pay your invoices. Stored securely and visible to Better Batt administrators only.</p>
            <Field title="Account name *"><input className={input} value={f.bank_account_name} onChange={set("bank_account_name")} /></Field>
            <Field title="BSB *"><input className={input} inputMode="numeric" value={f.bank_bsb} onChange={set("bank_bsb")} placeholder="123-456" /></Field>
            <Field title="Account number *"><input className={input} inputMode="numeric" value={f.bank_account_number} onChange={set("bank_account_number")} /></Field>
          </>
        )}

        {step === 6 && (
          <>
            <p className="rounded-lg bg-[#f2f0ec] p-3 text-sm">
              <strong>Optional: get paid faster.</strong> Instead of writing your own paperwork, you can turn a finished job into a tax invoice with one tap. It is already filled in from the work order.
            </p>
            <ol className="space-y-2.5 text-sm">
              {[
                ["Finish the job", "Do the work and add any extras on the work order in the app."],
                ["Sign the SWMS", "You fill in the SWMS on site, as normal."],
                ["Inspection passed", "Better Batt books the inspection. When it passes, the Create tax invoice button appears."],
                ["Check and submit", "The invoice shows your ABN, GST and bank details. Check it and tap Submit."],
                ["We approve and pay", "Better Batt checks it and pays you. Any extras you added are paid once approved, and show on the invoice as unapproved until then."],
              ].map(([t, d], i) => (
                <li key={i} className="flex gap-3">
                  <span className="mt-0.5 flex h-6 w-6 flex-none items-center justify-center rounded-full bg-accent text-xs font-bold text-white">{i + 1}</span>
                  <span>
                    <strong>{t}.</strong> {d}
                  </span>
                </li>
              ))}
            </ol>
            <label className="flex items-start gap-3 rounded-xl border border-[var(--border)] bg-white p-3 text-sm">
              <input type="checkbox" className="mt-1" checked={f.invoicing_opt_in} onChange={(e) => setF({ ...f, invoicing_opt_in: e.target.checked })} />
              <span>
                <strong>Yes, I would like to submit my tax invoices through the app.</strong>
                <span className="block text-xs text-[var(--muted)]">Optional. You can leave this unticked and ask the office to switch it on later.</span>
              </span>
            </label>
          </>
        )}

        {step === 7 && (
          <>
            <div className="max-h-[50vh] overflow-y-auto rounded-xl border border-[var(--border)] bg-white p-4 text-sm leading-relaxed">
              {parseAgreement(agreement).map((b, i) =>
                b.type === "heading" ? (
                  <h2 key={i} className="mt-3 text-sm font-bold first:mt-0">{b.text}</h2>
                ) : (
                  <p key={i} className="mt-1 whitespace-pre-line text-[#333]">{b.text}</p>
                )
              )}
            </div>
            <p className="text-xs text-[var(--muted)]">Scroll to read the whole agreement before signing.</p>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0" />
              <span>
                <strong>Working agreement.</strong> I have read and agree to this working agreement.
              </span>
            </label>
            {ACKNOWLEDGEMENTS.map((a) => (
              <label key={a.key} className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={!!acks[a.key]} onChange={(e) => setAcks({ ...acks, [a.key]: e.target.checked })} className="mt-0.5 h-5 w-5 shrink-0" />
                <span>
                  <strong>{a.title}.</strong> {a.text}
                </span>
              </label>
            ))}
            <Field title="Type your full name *"><input className={input} value={signedName} onChange={(e) => setSignedName(e.target.value)} /></Field>
            <div>
              <span className={label}>Signature *</span>
              <div className="mt-1"><SignaturePad onChange={setSignature} /></div>
            </div>
          </>
        )}
      </div>

      {error && <p className="mt-4 rounded-lg bg-[#fde8e8] p-3 text-sm text-[#b91c1c]">{error}</p>}

      <div className="mt-6 flex gap-3">
        {step > 0 && (
          <button type="button" onClick={() => go(step - 1)} className="rounded-lg border border-[var(--border)] bg-white px-5 py-3 text-sm font-medium">
            Back
          </button>
        )}
        {step < STEPS.length - 1 ? (
          <button type="button" onClick={next} className="flex-1 rounded-lg bg-accent px-5 py-3 text-sm font-semibold text-white">
            {step === 0 ? "Start my application" : "Next"}
          </button>
        ) : (
          <button type="button" onClick={submit} disabled={submitting} className="flex-1 rounded-lg bg-accent px-5 py-3 text-sm font-semibold text-white disabled:opacity-60">
            {submitting ? "Submitting..." : "Sign and submit"}
          </button>
        )}
      </div>
      {step > 0 && <p className="mt-3 text-center text-xs text-[var(--muted)]">Your progress is saved on this phone - you can close this and come back to the link later.</p>}
    </main>
  );
}
