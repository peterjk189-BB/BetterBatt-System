"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import type { CompanyDocumentSend } from "@/lib/companyDocs";

/**
 * On the customer record: email Better Batt's current public liability certificate to this customer,
 * and show when it was last sent and whether they have the current one.
 */
export default function SendPlCertificate({ customerId, defaultTo }: { customerId: string; defaultTo: string }) {
  const supabase = createClient();
  const [sends, setSends] = useState<CompanyDocumentSend[] | null>(null);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [notSetUp, setNotSetUp] = useState(false);
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState(defaultTo);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    (async () => {
      const [s, d] = await Promise.all([
        supabase.from("company_document_sends").select("*").eq("customer_id", customerId).order("sent_at", { ascending: false }).limit(5),
        supabase.from("company_documents").select("id").eq("doc_type", "Public liability").eq("is_current", true).order("created_at", { ascending: false }).limit(1),
      ]);
      if (s.error) return setNotSetUp(true);
      setSends((s.data ?? []) as CompanyDocumentSend[]);
      setCurrentId(((d.data ?? [])[0] as any)?.id ?? null);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerId]);

  useEffect(() => setTo(defaultTo), [defaultTo]);

  async function send() {
    setSending(true);
    setMsg(null);
    try {
      const res = await fetch("/api/company-documents/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to, note, customer_id: customerId }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) return setMsg({ ok: false, text: j.error || "Couldn't send it." });
      setMsg({ ok: true, text: `Sent to ${j.to}.` });
      if (j.send) setSends([j.send, ...(sends ?? [])]);
      setNote("");
      setOpen(false);
    } catch {
      setMsg({ ok: false, text: "Couldn't reach the server." });
    } finally {
      setSending(false);
    }
  }

  if (notSetUp) return null; // migration 0126 not run yet
  const last = sends?.[0];
  const hasCurrent = !!last && !!currentId && last.document_id === currentId;

  return (
    <div className="mt-2 border-t border-[var(--border)] pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Our public liability certificate</h3>
        <button
          type="button"
          onClick={() => setOpen(!open)}
          disabled={!currentId}
          title={currentId ? "" : "Upload it on the Company Documents page first"}
          className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm font-medium hover:border-accent disabled:opacity-50"
        >
          Send public liability certificate
        </button>
      </div>
      <p className="mt-1 text-xs text-[var(--muted)]">
        {sends === null
          ? "Loading…"
          : !currentId
          ? <>No certificate on file yet. Upload it on the <Link href="/dashboard/company-documents" className="text-accent hover:underline">Company Documents</Link> page.</>
          : last
          ? `Last sent ${new Date(last.sent_at).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })} to ${last.sent_to}${last.sent_by ? ` by ${last.sent_by}` : ""}. ${hasCurrent ? "They have the current certificate." : "That was an older certificate — they don't have the current one."}`
          : "Not sent to this customer yet."}
      </p>
      {open && (
        <div className="mt-3 rounded-lg border border-[var(--border)] p-3">
          <label className="flex flex-col gap-1 text-sm">
            Email to
            <input className="rounded-lg border border-[var(--border)] px-3 py-2" value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@builder.com.au" />
          </label>
          <label className="mt-3 flex flex-col gap-1 text-sm">
            Message <span className="text-xs text-[var(--muted)]">(optional)</span>
            <textarea rows={2} className="rounded-lg border border-[var(--border)] px-3 py-2" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button
            type="button"
            onClick={send}
            disabled={sending || !to.trim()}
            className="mt-3 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          >
            {sending ? "Sending…" : "Send"}
          </button>
        </div>
      )}
      {msg && <div className={`mt-2 rounded-lg px-3 py-2 text-sm ${msg.ok ? "bg-green-50 text-green-900" : "bg-red-50 text-red-900"}`}>{msg.text}</div>}
    </div>
  );
}
