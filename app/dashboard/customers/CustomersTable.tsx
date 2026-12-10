"use client";

import CallLink, { PhoneLink } from "../CallLink";
import Link from "next/link";
import CrmPanel from "@/app/dashboard/crm/CrmPanel";
import { Fragment, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import CustomerRating, { GradeBadge } from "./CustomerRating";
import type { Grade } from "@/lib/builderRating";
import { logAudit } from "@/lib/audit";
import OtherContacts from "./OtherContacts";
import SendPlCertificate from "./SendPlCertificate";

type Customer = {
  id: string;
  name: string;
  category: "Builder" | "Retro Fit" | "Private";
  discount_pct: number;
  payment_terms: "7 Days" | "COD" | "14 Days" | "30 Days" | "Payment in advance" | "Deposit Account";
  contact_name: string | null;
  address?: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  accounts_contact_name?: string | null;
  accounts_contact_email?: string | null;
  accounts_contact_phone?: string | null;
  statement_account?: boolean;
  rating_override?: string | null;
  /** Default price level for inventory sales: "retail" | "trade" | "regency" (migration 0091). */
  price_tier?: string | null;
  archived: boolean;
};

const CATEGORY_COLORS: Record<string, string> = {
  Builder: "bg-blue-100 text-blue-800",
  "Retro Fit": "bg-green-100 text-green-800",
  Private: "bg-yellow-100 text-yellow-800",
};

const emptyForm = {
  name: "",
  category: "Private" as Customer["category"],
  discount_pct: 0,
  payment_terms: "7 Days" as Customer["payment_terms"],
  contact_name: "",
  address: "",
  contact_phone: "",
  contact_email: "",
  accounts_contact_name: "",
  accounts_contact_email: "",
  accounts_contact_phone: "",
  statement_account: false,
  price_tier: "",
};

// A forgiving key for spotting the same customer typed two ways ("Smith Constructions Pty Ltd" = "smith constructions").
function nameKey(n: string) {
  return n
    .toLowerCase()
    .replace(/\b(pty|ltd|limited|p\/l|proprietary|the|and|group)\b/g, " ")
    .replace(/[^a-z0-9]/g, "");
}

export default function CustomersTable({
  initial, isAdmin, crmEnabled = false, grades = {}, contactText = {},
}: { initial: Customer[]; isAdmin: boolean; crmEnabled?: boolean; grades?: Record<string, Grade | null>; contactText?: Record<string, string> }) {
  const supabase = createClient();
  const [customers, setCustomers] = useState(initial);
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState<"All" | Customer["category"]>("All");
  const [letter, setLetter] = useState("");
  const [modalTab, setModalTab] = useState<"details" | "crm" | "rating">("details");
  const [mergeFrom, setMergeFrom] = useState<Customer | null>(null);
  const [mergeInto, setMergeInto] = useState("");
  const [merging, setMerging] = useState(false);
  const gradeMap = grades;

  // Existing customers that look like the one being typed (same name, one name inside the other, or same email).
  const dupes = (() => {
    const k = nameKey(form.name);
    const em = form.contact_email.trim().toLowerCase();
    if (k.length < 3 && !em) return [] as Customer[];
    return customers.filter(
      (c) =>
        c.id !== editing?.id &&
        ((k.length >= 3 && (nameKey(c.name) === k || (k.length >= 6 && nameKey(c.name).length >= 6 && (nameKey(c.name).includes(k) || k.includes(nameKey(c.name)))))) ||
          (em && (c.contact_email || "").trim().toLowerCase() === em))
    );
  })();

  function openNew() {
    setModalTab("details");
    setEditing(null);
    setForm(emptyForm);
    setModalOpen(true);
  }

  function openEdit(c: Customer) {
    setModalTab("details");
    setEditing(c);
    setForm({
      name: c.name,
      category: c.category,
      discount_pct: c.discount_pct,
      payment_terms: c.payment_terms,
      contact_name: c.contact_name || "",
      address: c.address || "",
      contact_phone: c.contact_phone || "",
      contact_email: c.contact_email || "",
      accounts_contact_name: c.accounts_contact_name || "",
      accounts_contact_email: c.accounts_contact_email || "",
      accounts_contact_phone: c.accounts_contact_phone || "",
      statement_account: !!c.statement_account,
      price_tier: c.price_tier || "",
    });
    setModalOpen(true);
  }

  async function save() {
    if (!editing && dupes.length > 0 && !confirm(`This looks like a customer you already have (${dupes.slice(0, 3).map((d) => d.name).join(", ")}). Save it as a new customer anyway?`)) return;
    setSaving(true);
    // Only send the statement flag once migration 0055 exists (or when it's being switched on).
    const { statement_account, address, price_tier, ...rest } = form;
    const payload: any = {
      ...rest,
      // Statement flag (migration 0055) and address (0063) are only sent once those columns exist or are used.
      ...(statement_account || customers.some((c) => c.statement_account !== undefined) ? { statement_account } : {}),
      // Price level (migration 0091) is only sent once the column exists or is being used.
      ...(price_tier || customers.some((c) => c.price_tier !== undefined) ? { price_tier: price_tier || null } : {}),
      ...(address.trim() || customers.some((c) => c.address !== undefined) ? { address: address.trim() || null } : {}),
    };
    if (editing) {
      const { data, error } = await supabase
        .from("customers")
        .update(payload)
        .eq("id", editing.id)
        .select()
        .single();
      if (!error && data) {
        setCustomers((prev) => prev.map((c) => (c.id === editing.id ? (data as Customer) : c)));
        setModalOpen(false);
        logAudit(supabase, { eventType: "update", entityType: "customer", entityId: data.id, entityLabel: data.name });
      } else if (error) {
        alert(error.message);
      }
    } else {
      const { data, error } = await supabase.from("customers").insert(payload).select().single();
      if (!error && data) {
        setCustomers((prev) => [data as Customer, ...prev]);
        setModalOpen(false);
        logAudit(supabase, { eventType: "create", entityType: "customer", entityId: data.id, entityLabel: data.name });
      } else if (error) {
        alert(error.message);
      }
    }
    setSaving(false);
  }

  async function doMerge() {
    const keep = customers.find((x) => x.id === mergeInto);
    if (!mergeFrom || !keep) return;
    if (!confirm(`Move everything from "${mergeFrom.name}" into "${keep.name}" and archive "${mergeFrom.name}"? This can't be undone automatically.`)) return;
    setMerging(true);
    const { error } = await supabase.rpc("merge_customers", { keep_id: keep.id, dup_id: mergeFrom.id });
    setMerging(false);
    if (error) {
      alert(/merge_customers/.test(error.message) ? "Run migration 0077 in Supabase first (merge customers)." : error.message);
      return;
    }
    setCustomers((prev) => prev.map((x) => (x.id === mergeFrom.id ? { ...x, archived: true } : x)));
    logAudit(supabase, { eventType: "update", entityType: "customer", entityId: keep.id, entityLabel: keep.name, details: `Merged "${mergeFrom.name}" into this customer` });
    setMergeFrom(null);
    setMergeInto("");
  }

  async function toggleArchive(c: Customer) {
    if (!c.archived && !confirm(`Archive ${c.name}? This hides them from normal views but can be restored.`)) {
      return;
    }
    const { data, error } = await supabase
      .from("customers")
      .update({ archived: !c.archived })
      .eq("id", c.id)
      .select()
      .single();
    if (!error && data) {
      setCustomers((prev) => prev.map((x) => (x.id === c.id ? (data as Customer) : x)));
      logAudit(supabase, {
        eventType: c.archived ? "update" : "delete",
        entityType: "customer",
        entityId: c.id,
        entityLabel: c.name,
        details: c.archived ? "Restored" : "Archived",
      });
    }
  }

  const CAT_ORDER: Customer["category"][] = ["Builder", "Retro Fit", "Private"];
  const firstLetter = (n: string) => {
    const ch = n.trim().charAt(0).toUpperCase();
    return /[A-Z]/.test(ch) ? ch : "#";
  };
  // Search the name, address, main and accounts contacts (name, phone, email) and other contacts.
  // Phone numbers match with or without spaces ("0412 345 678" = "0412345678").
  const q = search.trim().toLowerCase();
  const qDigits = q.replace(/[\s()+-]/g, "");
  const matches = (c: Customer) => {
    if (!q) return true;
    const hay = [c.name, c.address, c.contact_name, c.contact_phone, c.contact_email, c.accounts_contact_name, c.accounts_contact_phone, c.accounts_contact_email, contactText[c.id]]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    if (hay.includes(q)) return true;
    return /^\d{3,}$/.test(qDigits) && hay.replace(/[\s()+-]/g, "").includes(qDigits);
  };
  const base = customers
    .filter((c) => c.archived === showArchived)
    .filter(matches)
    .filter((c) => catFilter === "All" || c.category === catFilter);
  const lettersWithRows = new Set(base.map((c) => firstLetter(c.name)));
  const visible = base
    .filter((c) => !letter || firstLetter(c.name) === letter)
    .sort(
      (a, b) =>
        CAT_ORDER.indexOf(a.category) - CAT_ORDER.indexOf(b.category) ||
        a.name.localeCompare(b.name, "en", { sensitivity: "base" })
    );
  const catCount = (cat: string) =>
    customers.filter((c) => c.archived === showArchived && (cat === "All" || c.category === cat)).length;

  return (
    <div>
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Customers</h1>
        <button onClick={openNew} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white">
          Add customer
        </button>
      </div>

      <div className="mt-4 flex items-center gap-4">
        <input
          placeholder="Search name, contact, phone, email or address…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="rounded-lg border border-[var(--border)] w-full max-w-sm px-3 py-1.5 text-sm"
        />
        <button
          onClick={() => setShowArchived((s) => !s)}
          className="text-sm text-[var(--muted)] underline"
        >
          {showArchived ? "View active" : "View archived"}
        </button>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {(["All", ...CAT_ORDER] as const).map((cat) => (
          <button
            key={cat}
            onClick={() => setCatFilter(cat)}
            className={`rounded-full border px-3 py-1 text-sm ${catFilter === cat ? "border-accent bg-accent text-white" : "border-[var(--border)] bg-white"}`}
          >
            {cat === "All" ? "All" : cat === "Builder" ? "Builders" : cat} <span className="opacity-70">({catCount(cat)})</span>
          </button>
        ))}
      </div>

      <div className="mt-2 flex flex-wrap gap-1">
        <button
          onClick={() => setLetter("")}
          className={`rounded px-2 py-1 text-xs font-medium ${letter === "" ? "bg-[#201f1c] text-white" : "bg-white border border-[var(--border)]"}`}
        >
          A–Z
        </button>
        {"ABCDEFGHIJKLMNOPQRSTUVWXYZ#".split("").map((l) => {
          const has = lettersWithRows.has(l);
          return (
            <button
              key={l}
              disabled={!has}
              onClick={() => setLetter(letter === l ? "" : l)}
              className={`min-w-[1.75rem] rounded px-1.5 py-1 text-xs font-medium ${letter === l ? "bg-[#201f1c] text-white" : "bg-white border border-[var(--border)]"} ${has ? "" : "opacity-30"}`}
            >
              {l}
            </button>
          );
        })}
      </div>

      <div className="mt-4 overflow-x-auto rounded-xl border border-[var(--border)]">
        <table className="w-full text-sm">
          <thead className="bg-[#f2f0ec] text-left text-xs uppercase text-[var(--muted)]">
            <tr>
              <th className="px-4 py-2">Name</th>
              <th className="px-4 py-2">Address</th>
              <th className="px-4 py-2">Category</th>
              {crmEnabled && <th className="px-4 py-2">Rating</th>}
              <th className="px-4 py-2">Terms</th>
              <th className="px-4 py-2">Discount</th>
              <th className="px-4 py-2">Price level</th>
              <th className="px-4 py-2">Contact</th>
              <th className="px-4 py-2">Email</th>
              <th className="px-4 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((c, i) => (
              <Fragment key={c.id}>
              {(i === 0 || visible[i - 1].category !== c.category) && (
                <tr className="border-t border-[var(--border)] bg-[#f7f5f1]">
                  <td colSpan={10} className="px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
                    {c.category === "Builder" ? "Builders" : c.category} ({visible.filter((x) => x.category === c.category).length})
                  </td>
                </tr>
              )}
              <tr className="border-t border-[var(--border)]">
                <td className="px-4 py-2 font-medium"><button type="button" onClick={() => openEdit(c)} className="text-left hover:text-accent hover:underline" title="Click to edit">{c.name}</button></td>
                <td className="px-4 py-2 whitespace-pre-line text-[var(--muted)]">{c.address || "—"}</td>
                <td className="px-4 py-2">
                  <span className={`rounded-full px-2 py-0.5 text-xs ${CATEGORY_COLORS[c.category]}`}>
                    {c.category}
                  </span>
                </td>
                {crmEnabled && <td className="px-4 py-2"><button type="button" onClick={() => { openEdit(c); setModalTab("rating"); }}><GradeBadge grade={(c.rating_override as Grade) || gradeMap[c.id] || null} /></button></td>}
                <td className="px-4 py-2">{c.payment_terms}</td>
                <td className="px-4 py-2">{c.discount_pct}%</td>
                <td className="px-4 py-2">
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold text-white ${c.price_tier === "trade" ? "bg-green-800" : c.price_tier === "regency" ? "bg-black ring-1 ring-white/30" : "bg-blue-600"}`}>
                    {c.price_tier === "trade" ? "Trade" : c.price_tier === "regency" ? "Regency" : "Retail"}
                  </span>
                </td>
                <td className="px-4 py-2 text-[var(--muted)]">
                  {c.contact_name || c.contact_phone ? <>{c.contact_name}{c.contact_name && c.contact_phone ? " · " : ""}<PhoneLink phone={c.contact_phone} /></> : "—"}
                </td>
                <td className="px-4 py-2 text-[var(--muted)]">
                  {c.contact_email || "—"}
                  {c.accounts_contact_email && <div className="text-xs">Accounts: {c.accounts_contact_email}</div>}
                </td>
                <td className="px-4 py-2 text-right">
                  <button onClick={() => openEdit(c)} className="text-accent hover:underline">
                    Edit
                  </button>
                  {crmEnabled && c.category === "Builder" && (
                    <Link href={`/dashboard/customers/${c.id}/contract-pricing`} className="ml-3 text-accent hover:underline">
                      Contract pricing
                    </Link>
                  )}
                  {isAdmin && !c.archived && (
                    <button onClick={() => { setMergeFrom(c); setMergeInto(""); }} className="ml-3 text-[var(--muted)] hover:underline">
                      Merge
                    </button>
                  )}
                  {isAdmin && (
                    <button
                      onClick={() => toggleArchive(c)}
                      className="ml-3 text-[var(--muted)] hover:underline"
                    >
                      {c.archived ? "Restore" : "Archive"}
                    </button>
                  )}
                </td>
              </tr>
              </Fragment>
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-8 text-center text-[var(--muted)]">
                  No {showArchived ? "archived" : ""} customers found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl bg-[var(--surface)]">
            <div className="border-b border-[var(--border)] px-6 py-4">
              <h2 className="text-lg font-bold">{editing ? "Edit customer" : "Add customer"}</h2>
              {crmEnabled && editing && (
                <div className="mt-3 flex gap-1">
                  {([["details", "Details"], ["crm", "CRM"], ["rating", "Rating"]] as const).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setModalTab(k)}
                      className={`rounded-full px-4 py-1 text-sm font-medium ${modalTab === k ? "bg-[#201f1c] text-white" : "border border-[var(--border)] text-[var(--muted)]"}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {crmEnabled && editing && modalTab === "rating" && (
              <div className="flex-1 overflow-y-auto px-6 pb-4">
                <CustomerRating
                  customerId={editing.id}
                  name={editing.name}
                  override={editing.rating_override || null}
                  canOverride={isAdmin}
                  onOverride={(g) => {
                    setEditing({ ...editing, rating_override: g });
                    setCustomers((cs) => cs.map((x) => (x.id === editing.id ? { ...x, rating_override: g } : x)));
                  }}
                />
              </div>
            )}
            {crmEnabled && editing && modalTab === "crm" && (
              <div className="flex-1 overflow-y-auto px-6 pb-4">
                <CrmPanel
                  mode="customer"
                  seed={{
                    customerId: editing.id,
                    name: editing.name,
                    phone: editing.contact_phone,
                    email: editing.contact_email,
                    from: `customer ${editing.name}`,
                  }}
                />
              </div>
            )}
            <div className={`flex-1 space-y-4 overflow-y-auto px-6 py-4 ${crmEnabled && editing && (modalTab === "crm" || modalTab === "rating") ? "hidden" : ""}`}>
              <label className="flex flex-col gap-1 text-sm">
                Name
                <input
                  className="rounded-lg border border-[var(--border)] px-3 py-2"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
                {dupes.length > 0 && (
                  <span className="rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    Possible duplicate: {dupes.slice(0, 4).map((d) => `${d.name}${d.archived ? " (archived)" : ""}`).join(", ")}. Check before saving.
                  </span>
                )}
              </label>
              <div className="grid grid-cols-2 gap-4">
                <label className="flex flex-col gap-1 text-sm">
                  Category
                  <select
                    className="rounded-lg border border-[var(--border)] px-3 py-2"
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value as Customer["category"] })}
                  >
                    <option>Builder</option>
                    <option>Retro Fit</option>
                    <option>Private</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  Payment terms
                  <select
                    className="rounded-lg border border-[var(--border)] px-3 py-2"
                    value={form.payment_terms}
                    onChange={(e) =>
                      setForm({ ...form, payment_terms: e.target.value as Customer["payment_terms"] })
                    }
                  >
                    <option>7 Days</option>
                    <option>COD</option>
                    <option>14 Days</option>
                    <option>30 Days</option>
                    <option>Payment in advance</option>
                    <option>Deposit Account</option>
                  </select>
                </label>
              </div>
              <label className="flex flex-col gap-1 text-sm">
                Address (where they are located)
                <textarea
                  rows={2}
                  placeholder="Street, suburb, state, postcode"
                  className="rounded-lg border border-[var(--border)] px-3 py-2"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                Standing discount %
                <input
                  type="number"
                  step="0.1"
                  className="rounded-lg border border-[var(--border)] px-3 py-2"
                  value={form.discount_pct}
                  onChange={(e) => setForm({ ...form, discount_pct: Number(e.target.value) })}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                Price level for inventory sales
                <select
                  className="rounded-lg border border-[var(--border)] px-3 py-2"
                  value={form.price_tier}
                  onChange={(e) => setForm({ ...form, price_tier: e.target.value })}
                >
                  <option value="">Retail (default)</option>
                  <option value="trade">Trade</option>
                  <option value="regency">Regency</option>
                </select>
                <span className="text-xs text-[var(--muted)]">New invoices and supply-only quotes for this customer start on this price level. You can still change it on each one.</span>
              </label>
              <p className="text-xs text-[var(--muted)]">
                Contact details are usually captured per quote instead of here — only fill these in if
                this customer has a standing contact.
              </p>
              <label className="flex flex-col gap-1 text-sm">
                Contact name
                <input
                  className="rounded-lg border border-[var(--border)] px-3 py-2"
                  value={form.contact_name}
                  onChange={(e) => setForm({ ...form, contact_name: e.target.value })}
                />
              </label>
              <div className="grid grid-cols-2 gap-4">
                <label className="flex flex-col gap-1 text-sm">
                  <span className="flex items-center justify-between gap-2">Phone <CallLink phone={form.contact_phone} /></span>
                  <input
                    className="rounded-lg border border-[var(--border)] px-3 py-2"
                    value={form.contact_phone}
                    onChange={(e) => setForm({ ...form, contact_phone: e.target.value })}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  Email
                  <input
                    className="rounded-lg border border-[var(--border)] px-3 py-2"
                    value={form.contact_email}
                    onChange={(e) => setForm({ ...form, contact_email: e.target.value })}
                  />
                </label>
              </div>
              <div className="mt-2 border-t border-[var(--border)] pt-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Accounts contact (invoices)</h3>
                <p className="mb-3 mt-1 text-xs text-[var(--muted)]">
                  Who invoices are sent to. Invoices email this address first, then fall back to the contact email above.
                </p>
                <label className="flex flex-col gap-1 text-sm">
                  Accounts contact name
                  <input
                    className="rounded-lg border border-[var(--border)] px-3 py-2"
                    value={form.accounts_contact_name}
                    onChange={(e) => setForm({ ...form, accounts_contact_name: e.target.value })}
                  />
                </label>
                <div className="mt-3 grid grid-cols-2 gap-4">
                  <label className="flex flex-col gap-1 text-sm">
                    Accounts email
                    <input
                      type="email"
                      placeholder="accounts@builder.com.au"
                      className="rounded-lg border border-[var(--border)] px-3 py-2"
                      value={form.accounts_contact_email}
                      onChange={(e) => setForm({ ...form, accounts_contact_email: e.target.value })}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-sm">
                    <span className="flex items-center justify-between gap-2">Accounts phone <CallLink phone={form.accounts_contact_phone} /></span>
                    <input
                      className="rounded-lg border border-[var(--border)] px-3 py-2"
                      value={form.accounts_contact_phone}
                      onChange={(e) => setForm({ ...form, accounts_contact_phone: e.target.value })}
                    />
                  </label>
                </div>
                <label className="mt-3 flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.statement_account}
                    onChange={(e) => setForm({ ...form, statement_account: e.target.checked })}
                  />
                  Account holder – send monthly statements
                </label>
              </div>
              {editing ? (
                <>
                  <OtherContacts customerId={editing.id} />
                  <SendPlCertificate customerId={editing.id} defaultTo={form.contact_email} />
                </>
              ) : (
                <p className="mt-2 border-t border-[var(--border)] pt-4 text-xs text-[var(--muted)]">Save the customer first, then you can add other contacts (supervisor etc).</p>
              )}
            </div>
            <div className="flex justify-end gap-3 border-t border-[var(--border)] px-6 py-4">
              <button onClick={() => setModalOpen(false)} className="rounded-lg px-4 py-2 text-sm">
                Cancel
              </button>
              <button
                onClick={save}
                disabled={saving || !form.name}
                className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
              >
                {saving ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}

      {mergeFrom && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-xl bg-[var(--surface)] p-6">
            <h2 className="text-lg font-bold">Merge customer</h2>
            <p className="mt-2 text-sm text-[var(--muted)]">
              All quotes, invoices, site visits and notes for <strong>{mergeFrom.name}</strong> move to the customer you pick below.
              <strong> {mergeFrom.name}</strong> is then archived.
            </p>
            <label className="mt-4 flex flex-col gap-1 text-sm">
              Keep this customer
              <select value={mergeInto} onChange={(e) => setMergeInto(e.target.value)} className="rounded-lg border border-[var(--border)] px-3 py-2">
                <option value="">Choose…</option>
                {customers
                  .filter((x) => !x.archived && x.id !== mergeFrom.id)
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .map((x) => (
                    <option key={x.id} value={x.id}>{x.name}</option>
                  ))}
              </select>
            </label>
            <div className="mt-5 flex justify-end gap-3">
              <button onClick={() => setMergeFrom(null)} className="rounded-lg px-4 py-2 text-sm">Cancel</button>
              <button onClick={doMerge} disabled={!mergeInto || merging} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
                {merging ? "Merging..." : "Merge"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
