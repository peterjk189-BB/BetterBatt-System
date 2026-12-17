"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { logAudit } from "@/lib/audit";
import { quoteLabel } from "@/lib/quoteLabel";
import {
  BUILDER_TYPES,
  BUILD_AREAS,
  BUILD_STAGES,
  BUYING_METHODS,
  BUYS,
  LEAD_SOURCES,
  LOST_REASONS,
  PROSPECT_STAGES,
  TYPICAL_PRODUCTS,
  addDays,
  dateOf,
  dmy,
  estValue,
  fmtHours,
  hhmm,
  money,
  onSiteMinutes,
  staffName,
  ui,
  type Prospect,
  type StaffUser,
  type Visit,
} from "@/lib/fieldSales";
import { StagePill, StatusPill } from "../../Shared";
import VisitForm from "../../VisitForm";

type Contact = { id: string; name: string; role: string | null; phone: string | null; email: string | null };
type Site = { id: string; address: string | null; suburb: string | null; lots: string | null; build_stage: string | null; notes: string | null; sign_builder_name: string | null; created_at: string };
type Task = { id: string; title: string; due_date: string; done: boolean; assigned_to: string };

const EMPTY: Omit<Prospect, "id" | "created_at" | "updated_at"> = {
  name: "",
  customer_id: null,
  stage: "Target",
  lost_reason: null,
  rating: null,
  builder_type: null,
  builds_per_year: null,
  build_areas: [],
  typical_product: null,
  avg_value_per_build: null,
  current_supplier: null,
  why_switch: null,
  buys: [],
  buying_method: null,
  lead_source: null,
  office_address: null,
  office_suburb: null,
  phone: null,
  email: null,
  website: null,
  notes: null,
  owner_id: null,
  next_action: null,
  next_action_date: null,
  archived: false,
};

/** Next 10 working days from today, for planning a visit from the record. */
function nextWorkdays(today: string) {
  const out: string[] = [];
  let d = today;
  while (out.length < 10) {
    const dow = dateOf(d).getDay();
    if (dow !== 0 && dow !== 6) out.push(d);
    d = addDays(d, 1);
  }
  return out;
}

export default function ProspectRecord({
  prospect,
  contacts: initialContacts,
  sites: initialSites,
  visits,
  tasks,
  customer,
  quotes,
  staff,
  userId,
  repId,
  today,
}: {
  prospect: Prospect | null;
  contacts: Contact[];
  sites: Site[];
  visits: Visit[];
  tasks: Task[];
  customer: { id: string; name: string } | null;
  quotes: any[];
  staff: StaffUser[];
  userId: string;
  repId: string;
  today: string;
}) {
  const router = useRouter();
  const supabase = createClient();
  const isNew = !prospect;
  const [f, setF] = useState<typeof EMPTY>(() => (prospect ? { ...EMPTY, ...prospect } : { ...EMPTY, owner_id: repId }));
  const [dirty, setDirty] = useState(isNew);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [contacts, setContacts] = useState(initialContacts);
  const [sites, setSites] = useState(initialSites);
  const [newContact, setNewContact] = useState({ name: "", role: "", phone: "", email: "" });
  const [newSite, setNewSite] = useState({ address: "", suburb: "", lots: "", build_stage: "" });
  const [planning, setPlanning] = useState(false);
  const [followUp, setFollowUp] = useState(true);

  const set = (k: keyof typeof EMPTY, v: any) => {
    setF((x) => ({ ...x, [k]: v }));
    setDirty(true);
  };
  const toggleIn = (k: "build_areas" | "buys", v: string) => set(k, f[k].includes(v) ? f[k].filter((x) => x !== v) : [...f[k], v]);
  const num = (v: string) => (v.trim() === "" ? null : Number(v));

  async function save(extra?: Partial<typeof EMPTY>) {
    const row = { ...f, ...extra, name: (extra?.name ?? f.name).trim() };
    if (!row.name) return setErr("Enter the builder's name.");
    if (row.stage === "Lost" && !row.lost_reason) return setErr("Pick a reason lost.");
    setBusy(true);
    setErr("");
    if (isNew) {
      const { data, error } = await supabase.from("sales_prospects").insert({ ...row, created_by: userId }).select("id").single();
      setBusy(false);
      if (error || !data) return setErr(error?.message || "Couldn't save.");
      logAudit(supabase, { eventType: "create", entityType: "prospect", entityId: data.id, entityLabel: row.name } as any);
      router.push(`/dashboard/field-sales/prospects/${data.id}?rep=${repId}`);
      return;
    }
    const { error } = await supabase.from("sales_prospects").update(row).eq("id", prospect!.id);
    // A next action with a date becomes a follow-up in the owner's CRM "My day".
    if (!error && followUp && row.next_action && row.next_action_date && (row.next_action !== prospect!.next_action || row.next_action_date !== prospect!.next_action_date)) {
      await supabase.from("crm_tasks").insert({
        title: `${row.next_action} · ${row.name}`,
        kind: "Visit",
        due_date: row.next_action_date,
        assigned_to: row.owner_id || userId,
        prospect_id: prospect!.id,
        created_by: userId,
      });
    }
    setBusy(false);
    if (error) return setErr(error.message);
    setDirty(false);
    router.refresh();
  }

  async function setStage(stage: string) {
    if (stage === "Lost") {
      setF((x) => ({ ...x, stage: "Lost" as any }));
      setDirty(true);
      return;
    }
    setF((x) => ({ ...x, stage: stage as any, lost_reason: null }));
    if (!isNew) await save({ stage: stage as any, lost_reason: null });
  }

  async function convert() {
    if (!prospect) return;
    if (!confirm(`Create "${f.name}" as a Builder customer? Quotes, work orders and invoices can then be made for them.`)) return;
    setBusy(true);
    const main = contacts[0];
    const { data, error } = await supabase
      .from("customers")
      .insert({
        name: f.name.trim(),
        category: "Builder",
        contact_name: main?.name || null,
        contact_phone: main?.phone || f.phone || null,
        contact_email: main?.email || f.email || null,
        address: [f.office_address, f.office_suburb].filter(Boolean).join(", ") || null,
      })
      .select("id")
      .single();
    if (error || !data) {
      setBusy(false);
      return alert(error?.message || "Couldn't create the customer.");
    }
    if (contacts.length > 1) {
      await supabase.from("customer_contacts").insert(contacts.slice(1).map((c) => ({ customer_id: data.id, name: c.name, role: c.role, phone: c.phone, email: c.email })));
    }
    await supabase.from("sales_prospects").update({ customer_id: data.id }).eq("id", prospect.id);
    logAudit(supabase, { eventType: "create", entityType: "customer", entityId: data.id, entityLabel: f.name } as any);
    setBusy(false);
    router.refresh();
  }

  async function archive() {
    if (!prospect || !confirm("Archive this prospect? It disappears from the lists and map (visits stay in the reports).")) return;
    await supabase.from("sales_prospects").update({ archived: true }).eq("id", prospect.id);
    router.push(`/dashboard/field-sales/prospects?rep=${repId}`);
  }

  async function addContact() {
    if (!prospect || !newContact.name.trim()) return;
    const { data, error } = await supabase
      .from("sales_prospect_contacts")
      .insert({ prospect_id: prospect.id, name: newContact.name.trim(), role: newContact.role.trim() || null, phone: newContact.phone.trim() || null, email: newContact.email.trim() || null })
      .select()
      .single();
    if (error) return alert(error.message);
    setContacts((c) => [...c, data as Contact]);
    setNewContact({ name: "", role: "", phone: "", email: "" });
  }
  async function removeContact(id: string) {
    if (!confirm("Remove this contact?")) return;
    await supabase.from("sales_prospect_contacts").delete().eq("id", id);
    setContacts((c) => c.filter((x) => x.id !== id));
  }
  async function addSite() {
    if (!prospect || (!newSite.address.trim() && !newSite.suburb.trim())) return;
    const { data, error } = await supabase
      .from("sales_sites")
      .insert({ prospect_id: prospect.id, address: newSite.address.trim() || null, suburb: newSite.suburb.trim() || null, lots: newSite.lots.trim() || null, build_stage: newSite.build_stage || null, created_by: userId })
      .select()
      .single();
    if (error) return alert(error.message);
    setSites((s) => [data as Site, ...s]);
    setNewSite({ address: "", suburb: "", lots: "", build_stage: "" });
  }
  async function removeSite(id: string) {
    if (!confirm("Remove this site?")) return;
    await supabase.from("sales_sites").delete().eq("id", id);
    setSites((s) => s.filter((x) => x.id !== id));
  }

  const value = estValue(f);
  const done = visits.filter((v) => v.status === "Done");
  const hours = done.reduce((s, v) => s + onSiteMinutes(v), 0);
  const stepIdx = PROSPECT_STAGES.indexOf(f.stage);

  const sel = (k: keyof typeof EMPTY, opts: readonly string[], label: string) => (
    <label>
      <span className={ui.label}>{label}</span>
      <select className={ui.input} value={(f[k] as string) ?? ""} onChange={(e) => set(k, e.target.value || null)}>
        <option value="">—</option>
        {opts.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    </label>
  );
  const txt = (k: keyof typeof EMPTY, label: string, placeholder?: string) => (
    <label>
      <span className={ui.label}>{label}</span>
      <input className={ui.input} placeholder={placeholder} value={(f[k] as string) ?? ""} onChange={(e) => set(k, e.target.value || null)} />
    </label>
  );
  const chips = (k: "build_areas" | "buys", opts: readonly string[]) => (
    <div className="flex flex-wrap gap-1.5">
      {opts.map((o) => {
        const on = f[k].includes(o);
        return (
          <button type="button" key={o} onClick={() => toggleIn(k, o)} className={`rounded-full border px-2.5 py-1 text-xs ${on ? "border-accent bg-accent text-white" : "border-[var(--border)] text-[var(--muted)] hover:border-accent"}`}>
            {o}
          </button>
        );
      })}
    </div>
  );

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Link className="text-accent hover:underline" href={`/dashboard/field-sales/prospects?rep=${repId}`}>
            ‹ Prospects
          </Link>
          {!isNew && <StagePill stage={f.stage} />}
          {f.rating && <span className={`${ui.pill} border-[var(--text)] bg-[var(--text)] text-[var(--surface)]`}>Rating {f.rating}</span>}
          {customer && (
            <span className="text-[var(--muted)]">
              Customer:{" "}
              <Link className="text-accent hover:underline" href={`/dashboard/customers/${customer.id}`}>
                {customer.name}
              </Link>
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {!isNew && (
            <button className={ui.btn} onClick={() => setPlanning(true)}>
              Plan a visit
            </button>
          )}
          {!isNew && !customer && (
            <button className={ui.btn} onClick={convert} disabled={busy}>
              Convert to customer
            </button>
          )}
          {!isNew && (
            <button className={ui.btn} onClick={archive}>
              Archive
            </button>
          )}
          <button className={ui.btnPrimary} onClick={() => save()} disabled={busy || !dirty}>
            {busy ? "Saving…" : isNew ? "Create prospect" : dirty ? "Save changes" : "Saved"}
          </button>
        </div>
      </div>
      {err && <p className="mb-3 text-sm text-[var(--bb-bad)]">{err}</p>}

      <div className="mb-4 flex flex-wrap gap-1">
        {PROSPECT_STAGES.map((s, i) => {
          const cur = s === f.stage;
          const past = stepIdx >= 0 && i < stepIdx && !["Dormant", "Lost"].includes(f.stage) && i < 6;
          return (
            <button
              key={s}
              onClick={() => setStage(s)}
              className={`min-w-[90px] flex-1 rounded-md px-2 py-2 text-xs font-medium ${cur ? (s === "Lost" ? "bg-[var(--bb-bad)] text-white" : "bg-[var(--bb-good)] text-white") : past ? "bg-accent text-white" : "bg-[var(--bb-grid)] text-[var(--muted)] hover:text-[var(--text)]"}`}
            >
              {s}
            </button>
          );
        })}
      </div>
      {f.stage === "Lost" && (
        <div className="mb-4 max-w-sm">
          {sel("lost_reason", LOST_REASONS, "Reason lost")}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-4 xl:col-span-2">
          <section className={ui.card}>
            <h2 className="mb-3 font-bold">Builder profile</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {txt("name", "Builder name")}
              {sel("builder_type", BUILDER_TYPES, "Builder type")}
              <label>
                <span className={ui.label}>Builds per year</span>
                <input type="number" min={0} className={ui.input} value={f.builds_per_year ?? ""} onChange={(e) => set("builds_per_year", num(e.target.value))} />
              </label>
              <label>
                <span className={ui.label}>Rating</span>
                <select className={ui.input} value={f.rating ?? ""} onChange={(e) => set("rating", e.target.value || null)}>
                  <option value="">—</option>
                  <option value="A">A · big opportunity, chase hard</option>
                  <option value="B">B · worth regular visits</option>
                  <option value="C">C · keep in touch</option>
                </select>
              </label>
              <div className="sm:col-span-2">
                <span className={ui.label}>Where they build</span>
                {chips("build_areas", BUILD_AREAS)}
              </div>
              {sel("typical_product", TYPICAL_PRODUCTS, "Typical product")}
              <label>
                <span className={ui.label}>Average $ per build (ex GST)</span>
                <input type="number" min={0} step={50} className={ui.input} placeholder="3300" value={f.avg_value_per_build ?? ""} onChange={(e) => set("avg_value_per_build", num(e.target.value))} />
              </label>
              {txt("current_supplier", "Insulation installer / supplier they use now")}
              {txt("why_switch", "Why they'd switch", "Reliability, wrap and DPC on the same trip")}
              <div className="sm:col-span-2">
                <span className={ui.label}>What they&apos;d buy</span>
                {chips("buys", BUYS)}
              </div>
              {sel("buying_method", BUYING_METHODS, "How they buy")}
              {sel("lead_source", LEAD_SOURCES, "Lead source")}
              <label>
                <span className={ui.label}>Owner (rep)</span>
                <select className={ui.input} value={f.owner_id ?? ""} onChange={(e) => set("owner_id", e.target.value || null)}>
                  <option value="">Unassigned</option>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.full_name || "Unnamed user"}
                    </option>
                  ))}
                </select>
              </label>
              {txt("website", "Website")}
              {txt("office_address", "Office address")}
              {txt("office_suburb", "Office suburb")}
              {txt("phone", "Office phone")}
              {txt("email", "Office email")}
              <label className="sm:col-span-2">
                <span className={ui.label}>Notes</span>
                <textarea className={ui.input} rows={3} value={f.notes ?? ""} onChange={(e) => set("notes", e.target.value || null)} />
              </label>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--bg)] px-3 py-2.5 text-sm">
              <span>
                Estimated value per year{" "}
                <span className="text-xs text-[var(--muted)]">
                  {f.builds_per_year ?? "?"} builds × {f.avg_value_per_build ? money(Number(f.avg_value_per_build)) : "$?"} per build
                </span>
              </span>
              <span className="text-lg font-bold">{value ? money(value) : "—"}</span>
            </div>
          </section>

          {!isNew && (
            <section className={ui.card}>
              <h2 className="mb-3 font-bold">Contacts</h2>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {contacts.map((c) => (
                  <div key={c.id} className="rounded-lg border border-[var(--border)] p-2.5 text-sm">
                    <div className="flex justify-between gap-2">
                      <span className="font-semibold">
                        {c.name}
                        {c.role ? ` · ${c.role}` : ""}
                      </span>
                      <button className="text-xs text-[var(--muted)] hover:text-[var(--bb-bad)]" onClick={() => removeContact(c.id)} aria-label={`Remove ${c.name}`}>
                        Remove
                      </button>
                    </div>
                    <div className="text-xs text-[var(--muted)]">
                      {c.phone && <a href={`tel:${c.phone}`}>{c.phone}</a>}
                      {c.phone && c.email ? " · " : ""}
                      {c.email && <a href={`mailto:${c.email}`}>{c.email}</a>}
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                <input className={ui.input} placeholder="Name" value={newContact.name} onChange={(e) => setNewContact({ ...newContact, name: e.target.value })} />
                <input className={ui.input} placeholder="Role (Estimator)" value={newContact.role} onChange={(e) => setNewContact({ ...newContact, role: e.target.value })} />
                <input className={ui.input} placeholder="Phone" value={newContact.phone} onChange={(e) => setNewContact({ ...newContact, phone: e.target.value })} />
                <input className={ui.input} placeholder="Email" value={newContact.email} onChange={(e) => setNewContact({ ...newContact, email: e.target.value })} />
                <button className={ui.btn} onClick={addContact}>
                  Add contact
                </button>
              </div>
            </section>
          )}

          {!isNew && (
            <section className={ui.card}>
              <div className="mb-2 flex justify-between">
                <h2 className="font-bold">Building sites</h2>
                <Link className="text-sm text-accent hover:underline" href={`/dashboard/field-sales/map?rep=${repId}&focus=${prospect!.id}`}>
                  Show on map
                </Link>
              </div>
              <ul className="divide-y divide-[var(--border)] text-sm">
                {sites.map((s) => (
                  <li key={s.id} className="flex justify-between gap-2 py-2">
                    <span>
                      {[s.address, s.suburb].filter(Boolean).join(", ")}
                      <span className="text-xs text-[var(--muted)]">
                        {s.lots ? ` · ${s.lots} lots` : ""}
                        {s.build_stage ? ` · ${s.build_stage}` : ""} · added {dmy(s.created_at.slice(0, 10))}
                      </span>
                    </span>
                    <button className="text-xs text-[var(--muted)] hover:text-[var(--bb-bad)]" onClick={() => removeSite(s.id)}>
                      Remove
                    </button>
                  </li>
                ))}
                {sites.length === 0 && <li className="py-2 text-[var(--muted)]">No sites yet. Add where they&apos;re building now.</li>}
              </ul>
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
                <input className={ui.input + " sm:col-span-2"} placeholder="Address (Lot 12 Smith St)" value={newSite.address} onChange={(e) => setNewSite({ ...newSite, address: e.target.value })} />
                <input className={ui.input} placeholder="Suburb" value={newSite.suburb} onChange={(e) => setNewSite({ ...newSite, suburb: e.target.value })} />
                <select className={ui.input} value={newSite.build_stage} onChange={(e) => setNewSite({ ...newSite, build_stage: e.target.value })} aria-label="Build stage">
                  <option value="">Stage</option>
                  {BUILD_STAGES.map((b) => (
                    <option key={b}>{b}</option>
                  ))}
                </select>
                <button className={ui.btn} onClick={addSite}>
                  Add site
                </button>
              </div>
            </section>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <section className={ui.card}>
            <h2 className="mb-2 font-bold">Next step</h2>
            <div className="grid grid-cols-1 gap-2">
              <input className={ui.input} placeholder="Book trial job" value={f.next_action ?? ""} onChange={(e) => set("next_action", e.target.value || null)} />
              <input type="date" className={ui.input} value={f.next_action_date ?? ""} onChange={(e) => set("next_action_date", e.target.value || null)} />
              {!isNew && (
                <label className="flex items-center gap-2 text-xs text-[var(--muted)]">
                  <input type="checkbox" checked={followUp} onChange={(e) => setFollowUp(e.target.checked)} /> Add to {staffName(staff, f.owner_id || userId)}&apos;s CRM &ldquo;My day&rdquo; when saved
                </label>
              )}
            </div>
            {tasks.length > 0 && (
              <ul className="mt-3 divide-y divide-[var(--border)] text-sm">
                {tasks.map((t) => (
                  <li key={t.id} className={`flex justify-between gap-2 py-1.5 ${t.done ? "text-[var(--muted)] line-through" : ""}`}>
                    <span>{t.title}</span>
                    <span className="text-xs">{dmy(t.due_date)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {!isNew && (
            <section className={ui.card}>
              <h2 className="mb-2 font-bold">Field time on this builder</h2>
              <div className="grid grid-cols-3 gap-2 text-sm">
                <div>
                  <div className="text-xs text-[var(--muted)]">Visits</div>
                  <div className="text-xl font-bold">{done.length}</div>
                </div>
                <div>
                  <div className="text-xs text-[var(--muted)]">On site</div>
                  <div className="text-xl font-bold">{fmtHours(hours)}</div>
                </div>
                <div>
                  <div className="text-xs text-[var(--muted)]">Quotes</div>
                  <div className="text-xl font-bold">{quotes.length}</div>
                </div>
              </div>
            </section>
          )}

          {!isNew && (
            <section className={ui.card}>
              <h2 className="mb-1 font-bold">Visits</h2>
              {visits.length === 0 && <p className="text-sm text-[var(--muted)]">No visits yet. Use Plan a visit.</p>}
              <ul className="divide-y divide-[var(--border)] text-sm">
                {visits.map((v) => (
                  <li key={v.id} className="py-2.5">
                    <div className="flex justify-between gap-2">
                      <Link className="font-semibold hover:underline" href={`/dashboard/field-sales/visit/${v.id}`}>
                        {dmy(v.visit_date)} {hhmm(v.start_time)} · {v.visit_type}
                      </Link>
                      <StatusPill status={v.status} />
                    </div>
                    <div className="text-xs text-[var(--muted)]">
                      {staffName(staff, v.rep_id)}
                      {v.meeting_with ? ` · with ${v.meeting_with}` : ""}
                      {v.status === "Done" ? ` · ${fmtHours(onSiteMinutes(v))} on site` : ""}
                      {v.outcome ? ` · ${v.outcome}` : ""}
                    </div>
                    {v.outcome_notes && <div className="mt-1">{v.outcome_notes}</div>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {customer && (
            <section className={ui.card}>
              <h2 className="mb-1 font-bold">Quotes</h2>
              <ul className="divide-y divide-[var(--border)] text-sm">
                {quotes.map((q) => (
                  <li key={q.id} className="flex justify-between py-1.5">
                    <Link className="text-accent hover:underline" href={`/dashboard/quotes/${q.id}`}>
                      {quoteLabel(q)}
                    </Link>
                    <span className="text-xs text-[var(--muted)]">
                      {dmy(q.entry_date)} · {q.outcome}
                    </span>
                  </li>
                ))}
                {quotes.length === 0 && <li className="py-1.5 text-[var(--muted)]">None yet.</li>}
              </ul>
            </section>
          )}
        </div>
      </div>

      {planning && prospect && (
        <VisitForm
          repId={f.owner_id || repId}
          userId={userId}
          days={nextWorkdays(today)}
          prospects={[{ id: prospect.id, name: f.name, office_address: f.office_address, office_suburb: f.office_suburb, stage: f.stage }]}
          defaults={{ prospect_id: prospect.id, address: f.office_address ?? "", suburb: f.office_suburb ?? "" }}
          onClose={() => setPlanning(false)}
          onSaved={() => {
            setPlanning(false);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
