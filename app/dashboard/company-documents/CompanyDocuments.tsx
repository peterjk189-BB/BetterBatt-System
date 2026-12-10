"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { insuranceStatus, TONE_STYLES } from "@/lib/subInsurance";
import {
  companyDocPath,
  DOC_TYPES,
  fmtCover,
  fmtDate,
  PUBLIC_LIABILITY,
  setCompanyDocReminders,
  type CompanyDocument,
  type CompanyDocumentSend,
} from "@/lib/companyDocs";

type Send = CompanyDocumentSend & { customer_name?: string | null };
type Msg = { ok: boolean; text: string } | null;

const inputCls = "rounded-lg border border-[var(--border)] px-3 py-2";

function friendly(m: string) {
  return /does not exist|schema cache|relation/i.test(m)
    ? `${m} — the database hasn't been updated yet. Run 0126_company_documents.sql in Supabase (SQL Editor), then try again.`
    : m;
}

/** Status pill wording: the subcontractor helper says "Insured", which reads oddly for a licence. */
function statusFor(doc: CompanyDocument | undefined) {
  const s = insuranceStatus(doc?.expiry_date || null);
  if (s.tone === "none") return { ...s, label: doc ? "No expiry date" : "Nothing on file" };
  if (s.tone === "ok") return { ...s, label: "Current" };
  return s;
}

export default function CompanyDocuments({ initialDocs, initialSends }: { initialDocs: CompanyDocument[]; initialSends: Send[] }) {
  const [docs, setDocs] = useState(initialDocs);
  const [sends, setSends] = useState(initialSends);
  const [extraTypes, setExtraTypes] = useState<string[]>([]);
  const [addType, setAddType] = useState("");

  // Public liability always shows first; other types show once they have something on file (or were just added).
  const types: string[] = [PUBLIC_LIABILITY, ...DOC_TYPES.filter((t) => t !== PUBLIC_LIABILITY && (docs.some((d) => d.doc_type === t) || extraTypes.includes(t)))];
  for (const d of docs) if (!types.includes(d.doc_type)) types.push(d.doc_type);
  const unused = DOC_TYPES.filter((t) => !types.includes(t));

  return (
    <div>
      {types.map((t) => (
        <DocTypeCard
          key={t}
          docType={t}
          docs={docs.filter((d) => d.doc_type === t)}
          onDocs={(next) => setDocs([...next, ...docs.filter((d) => d.doc_type !== t)])}
          onSent={(s) => setSends([s, ...sends])}
        />
      ))}

      {unused.length > 0 && (
        <div className="mt-6 flex flex-wrap items-center gap-2 text-sm">
          <select className={inputCls} value={addType} onChange={(e) => setAddType(e.target.value)}>
            <option value="">Add another document…</option>
            {unused.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <button
            disabled={!addType}
            onClick={() => {
              setExtraTypes([...extraTypes, addType]);
              setAddType("");
            }}
            className="rounded-lg border border-[var(--border)] px-3 py-2 font-medium hover:border-accent disabled:opacity-50"
          >
            Add
          </button>
        </div>
      )}

      <div className="mt-8 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-[var(--muted)]">Certificates sent to customers</h3>
        {sends.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--muted)]">Nothing sent yet.</p>
        ) : (
          <table className="mt-3 w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-[var(--muted)]">
                <th className="py-1 pr-3 font-medium">Sent</th>
                <th className="py-1 pr-3 font-medium">Customer</th>
                <th className="py-1 pr-3 font-medium">To</th>
                <th className="py-1 font-medium">By</th>
              </tr>
            </thead>
            <tbody>
              {sends.map((s) => (
                <tr key={s.id} className="border-t border-[var(--border)]">
                  <td className="py-1.5 pr-3 whitespace-nowrap">
                    {new Date(s.sent_at).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}
                  </td>
                  <td className="py-1.5 pr-3">
                    {s.customer_name || "—"}
                    {s.project_id ? <span className="ml-1 text-xs text-[var(--muted)]">(with quote)</span> : null}
                  </td>
                  <td className="py-1.5 pr-3 break-all">{s.sent_to}</td>
                  <td className="py-1.5">{s.sent_by || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function DocTypeCard({
  docType,
  docs,
  onDocs,
  onSent,
}: {
  docType: string;
  docs: CompanyDocument[];
  onDocs: (next: CompanyDocument[]) => void;
  onSent: (s: Send) => void;
}) {
  const supabase = createClient();
  const input = useRef<HTMLInputElement | null>(null);
  const current = docs.find((d) => d.is_current);
  const history = docs.filter((d) => d !== current);
  const blank = { insurer: "", policy_number: "", cover_amount: "", start_date: "", expiry_date: "", notes: "" };
  const toForm = (d?: CompanyDocument) =>
    d
      ? {
          insurer: d.insurer || "",
          policy_number: d.policy_number || "",
          cover_amount: d.cover_amount != null ? String(d.cover_amount) : "",
          start_date: d.start_date || "",
          expiry_date: d.expiry_date || "",
          notes: d.notes || "",
        }
      : blank;
  const [form, setForm] = useState(toForm(current));
  const [busy, setBusy] = useState<"" | "uploading" | "reading" | "saving">("");
  const [msg, setMsg] = useState<Msg>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [sendTo, setSendTo] = useState("");
  const [sendNote, setSendNote] = useState("");
  const [sending, setSending] = useState(false);
  const [sendMsg, setSendMsg] = useState<Msg>(null);
  const status = statusFor(current ? { ...current, expiry_date: form.expiry_date || null } : undefined);
  const isPl = docType === PUBLIC_LIABILITY;

  useEffect(() => {
    setForm(toForm(current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id]);

  async function openFile(d: CompanyDocument) {
    if (!d.storage_path) return;
    const w = window.open("", "_blank");
    const { data, error } = await supabase.storage.from("attachments").createSignedUrl(d.storage_path, 3600);
    if (data?.signedUrl && w) w.location.href = data.signedUrl;
    else {
      w?.close();
      setMsg({ ok: false, text: `Couldn't open the file (${error?.message || "not found"}).` });
    }
  }

  async function persist(next: typeof form, label: string) {
    if (!current) return;
    setBusy("saving");
    const payload = {
      insurer: next.insurer.trim() || null,
      policy_number: next.policy_number.trim() || null,
      cover_amount: next.cover_amount ? Number(next.cover_amount) : null,
      start_date: next.start_date || null,
      expiry_date: next.expiry_date || null,
      notes: next.notes.trim() || null,
    };
    const { data: kept, error } = await supabase.from("company_documents").update(payload).eq("id", current.id).select().single();
    if (error || !kept) {
      setBusy("");
      return setMsg({ ok: false, text: friendly(error?.message || "The database didn't accept the change (no permission?).") });
    }
    onDocs(docs.map((d) => (d.id === current.id ? (kept as CompanyDocument) : d)));
    let reminder = "";
    if (payload.expiry_date !== current.expiry_date) {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user) {
        const e = await setCompanyDocReminders(supabase, docType, payload.expiry_date, user.id);
        reminder = e ? ` (couldn't set reminders: ${e})` : payload.expiry_date ? " Reminders set for 30 and 7 days before it expires." : "";
      }
    }
    setBusy("");
    setMsg({ ok: true, text: `${label}${reminder}` });
  }

  function autosave() {
    if (current && busy === "" && JSON.stringify(toForm(current)) !== JSON.stringify(form)) persist(form, "Details saved.");
  }

  async function upload(file: File) {
    setMsg(null);
    setBusy("uploading");
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const path = companyDocPath(docType, file.name);
    const { error: upErr } = await supabase.storage.from("attachments").upload(path, file);
    if (upErr) {
      setBusy("");
      return setMsg({ ok: false, text: friendly(upErr.message) });
    }

    // Read the certificate so the dates don't have to be typed (same reader as subcontractor certificates).
    setBusy("reading");
    let read: any = {};
    let readNote = "";
    if (/^(Public liability|Workers compensation|Vehicle insurance|Contract works)$/.test(docType)) {
      try {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch("/api/read-certificate", { method: "POST", body: fd });
        const j = await res.json().catch(() => ({}));
        if (res.ok && j.expiry_date) {
          read = j;
          readNote = " Details read from the certificate — check them below.";
        } else if (j.error === "not_configured") readNote = " Automatic reading isn't switched on, so enter the expiry date below.";
        else if (j.error === "too_large") readNote = " File is too big to read automatically (over 4MB) — enter the expiry date below.";
        else readNote = " Couldn't read an expiry date from that file — enter it below.";
      } catch {
        readNote = " Couldn't read the certificate — enter the expiry date below.";
      }
    }

    // A new upload is a renewal: it becomes the current one, carrying over details the reader didn't find.
    const row = {
      doc_type: docType,
      insurer: read.insurer || current?.insurer || null,
      policy_number: read.policy_number || current?.policy_number || null,
      cover_amount: read.cover_amount ?? current?.cover_amount ?? null,
      start_date: read.start_date || null,
      expiry_date: read.expiry_date || null,
      storage_path: path,
      file_name: file.name,
      is_current: true,
      uploaded_by: user?.id ?? null,
    };
    const { data: created, error } = await supabase.from("company_documents").insert(row).select().single();
    if (error || !created) {
      await supabase.storage.from("attachments").remove([path]);
      setBusy("");
      return setMsg({ ok: false, text: friendly(error?.message || "Couldn't save the document.") });
    }
    const older = docs.filter((d) => d.is_current).map((d) => d.id);
    if (older.length) await supabase.from("company_documents").update({ is_current: false }).in("id", older);
    onDocs([created as CompanyDocument, ...docs.map((d) => ({ ...d, is_current: false }))]);

    let reminder = "";
    if (user && row.expiry_date) {
      const e = await setCompanyDocReminders(supabase, docType, row.expiry_date, user.id);
      reminder = e ? ` (couldn't set reminders: ${e})` : " Reminders set for 30 and 7 days before it expires.";
    }
    setBusy("");
    setMsg({ ok: !!row.expiry_date, text: `${current ? "Renewed certificate uploaded — the previous one moved to history." : "Uploaded."}${readNote}${reminder}` });
  }

  async function remove(d: CompanyDocument) {
    if (!confirm(`Remove ${d.file_name || "this document"}? This can't be undone.`)) return;
    const { error } = await supabase.from("company_documents").delete().eq("id", d.id);
    if (error) return setMsg({ ok: false, text: friendly(error.message) });
    if (d.storage_path) await supabase.storage.from("attachments").remove([d.storage_path]);
    let next = docs.filter((x) => x.id !== d.id);
    // Removing the current one promotes the newest remaining document back to current.
    if (d.is_current && next.length) {
      const newest = next[0];
      await supabase.from("company_documents").update({ is_current: true }).eq("id", newest.id);
      next = next.map((x) => (x.id === newest.id ? { ...x, is_current: true } : x));
    }
    onDocs(next);
  }

  async function send() {
    setSending(true);
    setSendMsg(null);
    try {
      const res = await fetch("/api/company-documents/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: sendTo, note: sendNote }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) return setSendMsg({ ok: false, text: friendly(j.error || "Couldn't send it.") });
      setSendMsg({ ok: true, text: `Sent to ${j.to}.` });
      if (j.send) onSent({ ...j.send, customer_name: null });
      setSendTo("");
      setSendNote("");
    } catch {
      setSendMsg({ ok: false, text: "Couldn't reach the server." });
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="mt-6 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-[var(--muted)]">{docType}</h3>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${TONE_STYLES[status.tone]}`}>
          {status.label}
          {current?.expiry_date && status.tone !== "none" ? ` · ${fmtDate(form.expiry_date || current.expiry_date)}` : ""}
        </span>
      </div>
      {status.tone === "expired" && (
        <p className="mt-2 rounded-lg bg-[#fde8e8] px-3 py-2 text-sm text-[#b91c1c]">
          This certificate has expired. Ask the broker for the renewed certificate of currency and upload it here. It can&apos;t be sent to builders until then.
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <input
          ref={input}
          type="file"
          accept="image/*,.pdf"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) upload(f);
            e.target.value = "";
          }}
        />
        <button
          onClick={() => input.current?.click()}
          disabled={busy !== ""}
          className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white disabled:opacity-60"
        >
          {busy === "uploading" ? "Uploading…" : busy === "reading" ? "Reading certificate…" : current ? "Upload renewed certificate" : "Upload certificate"}
        </button>
        {current?.storage_path && (
          <button onClick={() => openFile(current)} className="max-w-[18rem] truncate text-sm text-accent hover:underline" title={current.file_name || ""}>
            {current.file_name || "View file"}
          </button>
        )}
        {isPl && current && (
          <button
            onClick={() => setSendOpen(!sendOpen)}
            className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm font-medium hover:border-accent"
          >
            Email certificate…
          </button>
        )}
      </div>

      {msg && <div className={`mt-3 rounded-lg px-3 py-2 text-sm ${msg.ok ? "bg-green-50 text-green-900" : "bg-red-50 text-red-900"}`}>{msg.text}</div>}

      {sendOpen && isPl && (
        <div className="mt-4 rounded-lg border border-[var(--border)] p-4">
          <p className="text-xs text-[var(--muted)]">
            To send it to a builder and keep a record on their account, use <b>Send public liability certificate</b> on the customer&apos;s record. Use this box for anyone else.
          </p>
          <label className="mt-3 flex flex-col gap-1 text-sm">
            Email to
            <input className={inputCls} value={sendTo} onChange={(e) => setSendTo(e.target.value)} placeholder="name@builder.com.au" />
          </label>
          <label className="mt-3 flex flex-col gap-1 text-sm">
            Message <span className="text-xs text-[var(--muted)]">(optional)</span>
            <textarea rows={2} className={inputCls} value={sendNote} onChange={(e) => setSendNote(e.target.value)} />
          </label>
          {sendMsg && <div className={`mt-3 rounded-lg px-3 py-2 text-sm ${sendMsg.ok ? "bg-green-50 text-green-900" : "bg-red-50 text-red-900"}`}>{sendMsg.text}</div>}
          <button
            onClick={send}
            disabled={sending || !sendTo.trim()}
            className="mt-3 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          >
            {sending ? "Sending…" : "Send"}
          </button>
        </div>
      )}

      {current && (
        <div className="mt-4 grid grid-cols-2 gap-4 text-sm">
          <label className="flex flex-col gap-1">
            Insurer / broker
            <input className={inputCls} value={form.insurer} onChange={(e) => setForm({ ...form, insurer: e.target.value })} onBlur={autosave} />
          </label>
          <label className="flex flex-col gap-1">
            Policy number
            <input className={inputCls} value={form.policy_number} onChange={(e) => setForm({ ...form, policy_number: e.target.value })} onBlur={autosave} />
          </label>
          <label className="flex flex-col gap-1">
            Cover ($)
            <input
              className={inputCls}
              inputMode="numeric"
              placeholder="e.g. 20000000"
              value={form.cover_amount}
              onChange={(e) => setForm({ ...form, cover_amount: e.target.value.replace(/[^\d.]/g, "") })}
              onBlur={autosave}
            />
            {form.cover_amount && <span className="text-xs text-[var(--muted)]">{fmtCover(Number(form.cover_amount))}</span>}
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              Start date
              <input type="date" className={inputCls} value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} onBlur={autosave} />
            </label>
            <label className="flex flex-col gap-1">
              Expiry date
              <input type="date" className={inputCls} value={form.expiry_date} onChange={(e) => setForm({ ...form, expiry_date: e.target.value })} onBlur={autosave} />
            </label>
          </div>
          <label className="col-span-2 flex flex-col gap-1">
            Notes <span className="text-xs text-[var(--muted)]">(office only, e.g. broker contact)</span>
            <textarea rows={2} className={inputCls} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} onBlur={autosave} />
          </label>
        </div>
      )}
      {current && (
        <button
          onClick={() => persist(form, "Details saved.")}
          disabled={busy !== ""}
          className="mt-3 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm font-medium hover:border-accent disabled:opacity-60"
        >
          {busy === "saving" ? "Saving…" : "Save details & set reminders"}
        </button>
      )}
      {!current && <p className="mt-3 text-sm text-[var(--muted)]">Upload the certificate (PDF or photo). The expiry date is read from it where possible, and reminders are set for 30 and 7 days before it runs out.</p>}

      {(history.length > 0 || current) && (
        <div className="mt-4 border-t border-[var(--border)] pt-3">
          <button onClick={() => setShowHistory(!showHistory)} className="text-sm text-[var(--muted)] hover:text-accent">
            {showHistory ? "▾" : "▸"} Previous certificates ({history.length})
          </button>
          {showHistory && (
            <ul className="mt-2 space-y-1 text-sm">
              {history.length === 0 && <li className="text-[var(--muted)]">None yet. When you upload a renewal, the current one moves here.</li>}
              {history.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-2">
                  <button onClick={() => openFile(d)} className="max-w-[18rem] truncate text-accent hover:underline" title={d.file_name || ""}>
                    {d.file_name || "File"}
                  </button>
                  <span className="text-xs text-[var(--muted)]">
                    {d.start_date ? `${fmtDate(d.start_date)} – ` : ""}
                    {d.expiry_date ? `to ${fmtDate(d.expiry_date)}` : `uploaded ${fmtDate(d.created_at.slice(0, 10))}`}
                  </span>
                  <button onClick={() => remove(d)} title="Remove" className="px-1 text-[var(--muted)] hover:text-red-700">
                    &times;
                  </button>
                </li>
              ))}
              {current && (
                <li className="pt-2">
                  <button onClick={() => remove(current)} className="text-xs text-[var(--muted)] hover:text-red-700">
                    Remove the current certificate (uploaded by mistake)
                  </button>
                </li>
              )}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
