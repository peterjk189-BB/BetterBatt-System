"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

/** One quote on a multi-unit site (quotes linked by site_group, migration 0115). */
export type SiteUnit = {
  id: string;
  label: string;
  lot_no: string | null;
  address: string | null;
  suburb: string | null;
  outcome: string;
  accepted: boolean;
  /** Quote total inc GST (lib/quoteTotals, the same sum as the quote page). */
  total: number;
};

function fmtCurrency(n: number) {
  return n.toLocaleString("en-AU", { style: "currency", currency: "AUD" });
}

const btn = "rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-accent disabled:opacity-60";
const input = "w-full rounded-lg border border-[var(--border)] px-3 py-2 text-sm";

/**
 * "Duplicate for other units": copies this quote (customer, products, m2, options, travel allowance, notes,
 * same prices) into new quotes, one per unit, each with its own quote number. Only the lot no. and address change.
 */
export function DuplicateUnitsButton({
  projectId,
  quoteLabel,
  lotNo,
  address,
  beforeOpen,
}: {
  projectId: string;
  quoteLabel: string;
  lotNo: string;
  address: string;
  /** Save unsaved changes first, so the copies match what's on screen. */
  beforeOpen?: () => Promise<unknown>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<{ lot_no: string; address: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<{ id: string; label: string }[]>([]);

  async function start() {
    if (beforeOpen) await beforeOpen();
    setRows([{ lot_no: "", address }]);
    setError("");
    setCreated([]);
    setOpen(true);
  }

  function setCount(n: number) {
    const count = Math.max(1, Math.min(40, Math.floor(n) || 1));
    setRows((prev) => (count <= prev.length ? prev.slice(0, count) : [...prev, ...Array.from({ length: count - prev.length }, () => ({ lot_no: "", address }))]));
  }

  async function create() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/quotes/duplicate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: projectId, units: rows }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not copy the quote");
        if (data.created?.length) setCreated(data.created);
        return;
      }
      setCreated(data.created || []);
      router.refresh();
    } catch {
      setError("Could not copy the quote");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button onClick={start} className={btn} title="Copy this quote for other units on the same site">
        Duplicate for other units
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !busy && setOpen(false)}>
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-[var(--surface,#fff)] p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-bold">Duplicate {quoteLabel} for other units</h2>
            {created.length === 0 || error ? (
              <>
                <p className="mt-1 text-sm text-[var(--muted)]">
                  Each unit gets its own quote number with the same customer, products, m², options, travel allowance and notes, at the same
                  prices. Only the lot no. and address change. Adjust any m² that differ after. The copies start as drafts (not emailed).
                </p>
                <label className="mt-4 flex items-center gap-2 text-sm">
                  How many more units?
                  <input
                    type="number"
                    min={1}
                    max={40}
                    className="w-20 rounded-lg border border-[var(--border)] px-3 py-2"
                    value={rows.length}
                    onChange={(e) => setCount(Number(e.target.value))}
                  />
                </label>
                <table className="mt-3 w-full text-sm">
                  <thead>
                    <tr className="text-left text-[var(--muted)]">
                      <th className="w-8 py-1">#</th>
                      <th className="w-32 py-1">Lot no.</th>
                      <th className="py-1">Address (with unit number)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={i}>
                        <td className="py-1 text-[var(--muted)]">{i + 1}</td>
                        <td className="py-1 pr-2">
                          <input
                            className={input}
                            placeholder={lotNo ? `was ${lotNo}` : "optional"}
                            value={r.lot_no}
                            onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, lot_no: e.target.value } : x)))}
                          />
                        </td>
                        <td className="py-1">
                          <input
                            className={input}
                            placeholder="e.g. 2/26 Beaumaris Parade"
                            value={r.address}
                            onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, address: e.target.value } : x)))}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {error && <div className="mt-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">{error}</div>}
                <div className="mt-4 flex justify-end gap-3">
                  <button onClick={() => setOpen(false)} disabled={busy} className="text-sm text-[var(--muted)] hover:underline">
                    Cancel
                  </button>
                  <button onClick={create} disabled={busy} className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
                    {busy ? "Creating..." : `Create ${rows.length} quote${rows.length === 1 ? "" : "s"}`}
                  </button>
                </div>
              </>
            ) : null}
            {created.length > 0 && (
              <div className="mt-3">
                <p className="text-sm text-[var(--bb-good,#2b7a3d)]">
                  ✓ Created {created.length} quote{created.length === 1 ? "" : "s"}. They're listed under "Units on this site" on each quote.
                </p>
                <ul className="mt-2 flex flex-wrap gap-2 text-sm">
                  {created.map((c) => (
                    <li key={c.id}>
                      <Link href={`/dashboard/quotes/${c.id}`} className="rounded border border-[var(--border)] px-2 py-1 font-semibold hover:border-accent">
                        {c.label}
                      </Link>
                    </li>
                  ))}
                </ul>
                {!error && (
                  <div className="mt-4 flex justify-end">
                    <button onClick={() => setOpen(false)} className={btn}>
                      Done
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/** Office-only list of the quotes for every unit on this site, with the site total and "mark ticked accepted". */
export function SiteUnitsPanel({ units, currentId }: { units: SiteUnit[]; currentId: string }) {
  const [ticked, setTicked] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [how, setHow] = useState("Phone");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  if (units.length < 2) return null;

  const live = units.filter((u) => u.outcome !== "Lost" && u.outcome !== "Cancelled");
  const siteTotal = live.reduce((s, u) => s + u.total, 0);
  const acceptedTotal = units.filter((u) => u.outcome === "Accepted" || u.outcome === "Complete").reduce((s, u) => s + u.total, 0);
  const canAccept = (u: SiteUnit) => !u.accepted && u.outcome !== "Accepted" && u.outcome !== "Complete";
  const acceptable = units.filter(canAccept);

  async function accept() {
    if (!name.trim()) return setMsg("Enter who accepted (the customer's name).");
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch("/api/quotes/site-accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: ticked, name, how }),
      });
      const data = await res.json();
      if (!res.ok) return setMsg(data.error || "Could not mark the units accepted");
      window.location.reload();
    } catch {
      setMsg("Could not mark the units accepted");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 rounded-xl border border-[var(--border)] p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">
          Units on this site <span className="text-sm font-normal text-[var(--muted)]">({units.length} quotes · office only, the customer sees each quote on its own)</span>
        </h2>
        <div className="text-sm">
          Site total <strong>{fmtCurrency(siteTotal)}</strong> inc GST
          {acceptedTotal > 0 && <span className="ml-2 text-[var(--muted)]">· accepted {fmtCurrency(acceptedTotal)}</span>}
        </div>
      </div>
      <table className="mt-2 w-full text-sm">
        <thead>
          <tr className="text-left text-[var(--muted)]">
            <th className="w-8 py-1">
              {acceptable.length > 0 && (
                <input
                  type="checkbox"
                  title="Tick all not yet accepted"
                  checked={acceptable.every((u) => ticked.includes(u.id))}
                  onChange={(e) => setTicked(e.target.checked ? acceptable.map((u) => u.id) : [])}
                />
              )}
            </th>
            <th className="py-1">Quote</th>
            <th className="py-1">Lot</th>
            <th className="py-1">Address</th>
            <th className="py-1">Outcome</th>
            <th className="py-1 text-right">Total inc GST</th>
          </tr>
        </thead>
        <tbody>
          {units.map((u) => (
            <tr key={u.id} className={`border-t border-[var(--border)] ${u.id === currentId ? "bg-amber-50" : ""}`}>
              <td className="py-1">
                {canAccept(u) && (
                  <input
                    type="checkbox"
                    checked={ticked.includes(u.id)}
                    onChange={(e) => setTicked(e.target.checked ? [...ticked, u.id] : ticked.filter((x) => x !== u.id))}
                  />
                )}
              </td>
              <td className="py-1 font-semibold">
                {u.id === currentId ? (
                  <span>{u.label} (this quote)</span>
                ) : (
                  <Link href={`/dashboard/quotes/${u.id}`} className="text-accent hover:underline">
                    {u.label}
                  </Link>
                )}
              </td>
              <td className="py-1">{u.lot_no || "—"}</td>
              <td className="py-1">{[u.address, u.suburb].filter(Boolean).join(", ") || "—"}</td>
              <td className="py-1">{u.outcome}</td>
              <td className="py-1 text-right">{fmtCurrency(u.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {ticked.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-green-50 p-3 text-sm">
          <span className="font-semibold">Builder accepted {ticked.length} unit{ticked.length === 1 ? "" : "s"}:</span>
          <select value={how} onChange={(e) => setHow(e.target.value)} className="rounded border px-2 py-1">
            {["Phone", "Email", "In person", "Text message", "Purchase order"].map((h) => (
              <option key={h}>{h}</option>
            ))}
          </select>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Who accepted (customer name)" className="rounded border px-2 py-1" />
          <button onClick={accept} disabled={busy} className="rounded px-3 py-1 font-semibold text-white disabled:opacity-60" style={{ background: "#2b7a3d" }}>
            {busy ? "Saving..." : "Mark ticked accepted"}
          </button>
          <button onClick={() => setTicked([])} className="underline">
            Cancel
          </button>
        </div>
      )}
      {msg && <div className="mt-2 text-sm text-[var(--bb-bad,#b42318)]">{msg}</div>}
    </div>
  );
}
