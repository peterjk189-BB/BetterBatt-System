"use client";

import { insuranceStatus, TONE_STYLES } from "@/lib/subInsurance";
import { Fragment, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { logAudit } from "@/lib/audit";
import MergeBox from "./MergeBox";
import SubcontractorPanel, { type Attachment } from "./SubcontractorPanel";
import OnboardingInvites, { type Invite } from "./OnboardingInvites";
import SubcontractorCards from "./SubcontractorCards";

type Subcontractor = {
  id: string;
  name: string;
  company_name: string | null;
  address: string | null;
  postcode: string | null;
  phone: string | null;
  home_phone: string | null;
  email: string | null;
  abn: string | null;
  commencement_date: string | null;
  finished_date: string | null;
  notes: string | null;
  active: boolean;
  archived: boolean;
  gst_registered: boolean;
  insurance_insurer?: string | null;
  insurance_policy?: string | null;
  insurance_cover?: number | null;
  insurance_expiry?: string | null;
  trading_name?: string | null;
  whitecard_number?: string | null;
  workers_comp_type?: string | null;
  workers_comp_expiry?: string | null;
  tickets?: { type?: string }[] | null;
  work_types?: string[] | null;
};

type ProfilePhoto = { subcontractor_id: string; storage_path: string; created_at: string };

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
}

const emptyForm = {
  name: "",
  company_name: "",
  address: "",
  postcode: "",
  phone: "",
  home_phone: "",
  email: "",
  abn: "",
  commencement_date: "",
  finished_date: "",
  notes: "",
  active: true,
  gst_registered: false,
};

function fmtDate(d: string | null) {
  return d ? new Date(d).toLocaleDateString("en-AU") : "—";
}

export default function SubcontractorsTable({
  initial,
  photos,
  isAdmin,
  invites = [],
  crewBySub = {},
  docsBySub = {},
  concernsBySub = {},
}: {
  initial: Subcontractor[];
  photos: ProfilePhoto[];
  isAdmin: boolean;
  invites?: Invite[];
  crewBySub?: Record<string, { whitecard_number: string | null }[]>;
  docsBySub?: Record<string, string[]>;
  concernsBySub?: Record<string, { count: number; serious: boolean }>;
}) {
  const supabase = createClient();
  const [subs, setSubs] = useState(initial);
  const [showArchived, setShowArchived] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [avatarUrls, setAvatarUrls] = useState<Record<string, string>>({});
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // Cards (ready-to-book view) or the original table. Remembered on this device.
  const [view, setView] = useState<"cards" | "list">("cards");
  useEffect(() => {
    try {
      if (window.localStorage.getItem("bb-subs-view") === "list") setView("list");
    } catch {
      /* ignore */
    }
  }, []);
  function pickView(v: "cards" | "list") {
    setView(v);
    try {
      window.localStorage.setItem("bb-subs-view", v);
    } catch {
      /* ignore */
    }
  }
  const [attachmentsBySub, setAttachmentsBySub] = useState<Record<string, Attachment[]>>({});

  // One profile photo per subcontractor — photos are ordered newest first, so the
  // first match per id is the current one.
  const photoBySub: Record<string, string> = {};
  for (const p of photos) {
    if (!photoBySub[p.subcontractor_id]) photoBySub[p.subcontractor_id] = p.storage_path;
  }

  useEffect(() => {
    let cancelled = false;
    async function loadAvatars() {
      const entries = await Promise.all(
        Object.entries(photoBySub).map(async ([subId, path]) => {
          const { data } = await supabase.storage.from("attachments").createSignedUrl(path, 3600);
          return [subId, data?.signedUrl] as const;
        })
      );
      if (cancelled) return;
      const next: Record<string, string> = {};
      for (const [id, url] of entries) if (url) next[id] = url;
      setAvatarUrls(next);
    }
    if (Object.keys(photoBySub).length > 0) loadAvatars();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photos]);

  function openNew() {
    setForm(emptyForm);
    setModalOpen(true);
  }

  async function save() {
    setSaving(true);
    const payload = {
      ...form,
      commencement_date: form.commencement_date || null,
      finished_date: form.finished_date || null,
    };
    const { data, error } = await supabase.from("subcontractors").insert(payload).select().single();
    if (!error && data) {
      setSubs((prev) => [data as Subcontractor, ...prev]);
      setModalOpen(false);
      logAudit(supabase, {
        eventType: "create",
        entityType: "subcontractor",
        entityId: data.id,
        entityLabel: data.name,
      });
    } else if (error) alert(error.message);
    setSaving(false);
  }

  async function toggleExpand(id: string) {
    if (expandedId === id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(id);
    if (!attachmentsBySub[id]) {
      const { data } = await supabase
        .from("attachments")
        .select("id, category, storage_path, file_name, created_at")
        .eq("subcontractor_id", id)
        .order("created_at", { ascending: false });
      setAttachmentsBySub((prev) => ({ ...prev, [id]: (data as Attachment[]) ?? [] }));
    }
  }

  // Keep the list's small avatar in sync when the profile photo is changed from the
  // expanded panel below.
  async function handleAttachmentsChange(subId: string, files: Attachment[]) {
    setAttachmentsBySub((prev) => ({ ...prev, [subId]: files }));
    const photo = files.find((f) => f.category === "Profile Photo");
    if (!photo) {
      setAvatarUrls((prev) => {
        const next = { ...prev };
        delete next[subId];
        return next;
      });
      return;
    }
    const { data } = await supabase.storage.from("attachments").createSignedUrl(photo.storage_path, 3600);
    if (data?.signedUrl) {
      setAvatarUrls((prev) => ({ ...prev, [subId]: data.signedUrl }));
    }
  }

  async function toggleArchive(s: Subcontractor) {
    if (!s.archived && !confirm(`Archive ${s.name}?`)) return;
    const { data, error } = await supabase
      .from("subcontractors")
      .update({ archived: !s.archived })
      .eq("id", s.id)
      .select()
      .single();
    if (!error && data) {
      setSubs((prev) => prev.map((x) => (x.id === s.id ? (data as Subcontractor) : x)));
      logAudit(supabase, {
        eventType: s.archived ? "update" : "delete",
        entityType: "subcontractor",
        entityId: s.id,
        entityLabel: s.name,
        details: s.archived ? "Restored" : "Archived",
      });
    }
  }

  const visible = subs.filter((s) => s.archived === showArchived);

  return (
    <div>
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Subcontractors</h1>
        <button onClick={openNew} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white">
          Add subcontractor
        </button>
      </div>

      {isAdmin && <OnboardingInvites initial={invites} onApproved={(sub) => setSubs((prev) => [sub as Subcontractor, ...prev])} />}

      <div className="mt-4 flex items-center justify-between gap-3">
        <button onClick={() => setShowArchived((v) => !v)} className="text-sm text-[var(--muted)] underline">
          {showArchived ? "View active" : "View archived"}
        </button>
        <div className="flex overflow-hidden rounded-lg border border-[var(--border)] bg-white text-sm">
          {(["cards", "list"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => pickView(v)}
              className={`px-3.5 py-1.5 ${view === v ? "bg-[#1f2328] font-semibold text-white" : ""}`}
            >
              {v === "cards" ? "Cards" : "List"}
            </button>
          ))}
        </div>
      </div>

      {view === "cards" && <SubcontractorCards subs={visible} avatarUrls={avatarUrls} docsBySub={docsBySub} crewBySub={crewBySub} concernsBySub={concernsBySub} />}

      <div className={`mt-4 overflow-x-auto rounded-xl border border-[var(--border)] ${view === "cards" ? "hidden" : ""}`}>
        <table className="w-full whitespace-nowrap text-sm">
          <thead className="text-left text-xs uppercase text-[var(--muted)]">
            <tr>
              <th className="px-3 py-2">Name</th>
              <th className="px-3 py-2">Company</th>
              <th className="px-3 py-2">Mobile</th>
              <th className="px-3 py-2">Email</th>
              <th className="px-3 py-2">ABN</th>
              <th className="px-3 py-2">Insurance</th>
              <th className="px-3 py-2">Active</th>
              <th className="px-3 py-2">GST</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((s) => (
              <Fragment key={s.id}>
                <tr className="border-t border-[var(--border)]">
                  <td className="px-3 py-2 font-medium">
                    <button onClick={() => toggleExpand(s.id)} className="flex items-center gap-2">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[var(--border)] bg-[#f2f0ec] text-xs font-semibold text-[var(--muted)]">
                        {avatarUrls[s.id] ? (
                          <img src={avatarUrls[s.id]} alt={s.name} className="h-full w-full object-cover" />
                        ) : (
                          initials(s.name)
                        )}
                      </span>
                      <span className="text-accent hover:underline">{s.name}</span>
                    </button>
                  </td>
                  <td className="px-3 py-2 text-[var(--muted)]">
                    {s.company_name ? (
                      <button onClick={() => toggleExpand(s.id)} className="text-accent hover:underline">
                        {s.company_name}
                      </button>
                    ) : (
                      "—"
                    )}
                  </td>
                <td className="px-3 py-2">{s.phone || "—"}</td>
                <td className="px-3 py-2">{s.email || "—"}</td>
                <td className="px-3 py-2 text-[var(--muted)]">{s.abn || "—"}</td>
                <td className="px-3 py-2">
                  {(() => {
                    const st = insuranceStatus(s.insurance_expiry);
                    return (
                      <button onClick={() => toggleExpand(s.id)} className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONE_STYLES[st.tone]}`}>
                        {st.tone === "ok" && s.insurance_expiry ? `Insured · ${new Date(s.insurance_expiry + "T00:00:00").toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}` : st.label}
                      </button>
                    );
                  })()}
                </td>
                <td className="px-3 py-2">
                  {s.active ? (
                    <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs text-green-800">Active</span>
                  ) : (
                    <span className="rounded-full bg-gray-200 px-2 py-0.5 text-xs text-gray-700">Inactive</span>
                  )}
                </td>
                <td className="px-3 py-2">
                  {s.gst_registered ? (
                    <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs text-blue-800">Yes</span>
                  ) : (
                    <span className="rounded-full bg-gray-200 px-2 py-0.5 text-xs text-gray-700">No</span>
                  )}
                </td>
                <td className="px-3 py-2 text-right">
                  {isAdmin && (
                    <button onClick={() => toggleArchive(s)} className="text-[var(--muted)] hover:underline">
                      {s.archived ? "Restore" : "Archive"}
                    </button>
                  )}
                </td>
              </tr>
              {expandedId === s.id && (
                <tr className="border-t border-[var(--border)] bg-[#faf9f7]">
                  <td colSpan={9} className="px-4 py-5">
                    {isAdmin && (
                      <MergeBox keepId={s.id} keepName={s.name} others={subs.filter((x) => x.id !== s.id && !x.archived).map((x) => ({ id: x.id, name: x.name }))} />
                    )}
                    <SubcontractorPanel
                      subcontractor={s}
                      attachments={attachmentsBySub[s.id] ?? []}
                      isAdmin={isAdmin}
                      onSubcontractorChange={(updated) =>
                        setSubs((prev) => prev.map((x) => (x.id === updated.id ? { ...x, ...updated } : x)))
                      }
                      onAttachmentsChange={(files) => handleAttachmentsChange(s.id, files)}
                    />
                  </td>
                </tr>
              )}
              </Fragment>
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-8 text-center text-[var(--muted)]">
                  No subcontractors found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl bg-[var(--surface)]">
            <div className="border-b border-[var(--border)] px-6 py-4">
              <h2 className="text-lg font-bold">Add subcontractor</h2>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
              <div className="grid grid-cols-2 gap-4">
                <label className="flex flex-col gap-1 text-sm">
                  Name
                  <input
                    className="rounded-lg border border-[var(--border)] px-3 py-2"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  Company
                  <input
                    className="rounded-lg border border-[var(--border)] px-3 py-2"
                    value={form.company_name}
                    onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                  />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <label className="flex flex-col gap-1 text-sm">
                  Address
                  <input
                    className="rounded-lg border border-[var(--border)] px-3 py-2"
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  Postcode
                  <input
                    className="rounded-lg border border-[var(--border)] px-3 py-2"
                    value={form.postcode}
                    onChange={(e) => setForm({ ...form, postcode: e.target.value })}
                  />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <label className="flex flex-col gap-1 text-sm">
                  Mobile
                  <input
                    className="rounded-lg border border-[var(--border)] px-3 py-2"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  Home phone
                  <input
                    className="rounded-lg border border-[var(--border)] px-3 py-2"
                    value={form.home_phone}
                    onChange={(e) => setForm({ ...form, home_phone: e.target.value })}
                  />
                </label>
              </div>
              <label className="flex flex-col gap-1 text-sm">
                Email
                <input
                  className="rounded-lg border border-[var(--border)] px-3 py-2"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                ABN
                <input
                  className="rounded-lg border border-[var(--border)] px-3 py-2"
                  value={form.abn}
                  onChange={(e) => setForm({ ...form, abn: e.target.value })}
                  placeholder="Leave blank if paid as an individual"
                />
              </label>
              <div className="grid grid-cols-2 gap-4">
                <label className="flex flex-col gap-1 text-sm">
                  Commencement date
                  <input
                    type="date"
                    className="rounded-lg border border-[var(--border)] px-3 py-2"
                    value={form.commencement_date}
                    onChange={(e) => setForm({ ...form, commencement_date: e.target.value })}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  Finished date
                  <input
                    type="date"
                    className="rounded-lg border border-[var(--border)] px-3 py-2"
                    value={form.finished_date}
                    onChange={(e) => setForm({ ...form, finished_date: e.target.value })}
                  />
                </label>
              </div>
              <label className="flex flex-col gap-1 text-sm">
                Notes
                <textarea
                  className="rounded-lg border border-[var(--border)] px-3 py-2"
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => setForm({ ...form, active: e.target.checked })}
                />
                Active
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.gst_registered}
                  onChange={(e) => setForm({ ...form, gst_registered: e.target.checked })}
                />
                GST registered
              </label>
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
    </div>
  );
}
