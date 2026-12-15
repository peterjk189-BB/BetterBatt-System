"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { ReturnPart } from "./ManualReturn";

export type ExtraRow = { id: string; part_id: string; multi: number; packs: number; note: string | null; created_at: string; stock_moved: boolean; cost: number };

/**
 * Extra stock used on this job (migration 0129), e.g. the contractor ran short and took 3 more packs.
 * Adds to the job's material cost and, if taken from our warehouse, comes off stock.
 * Contractor pay comes from the work order m², which this never changes.
 */
export default function ExtraStock({ workOrderId, parts, rows, available }: { workOrderId: string; parts: ReturnPart[]; rows: ExtraRow[]; available: boolean }) {
  const supabase = createClient();
  const router = useRouter();
  const [partId, setPartId] = useState(""); // blank: a product must be chosen, so nothing goes on the wrong one
  const [multi, setMulti] = useState("");
  const [packs, setPacks] = useState("");
  const [fromStock, setFromStock] = useState(true);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameOf = (id: string) => parts.find((p) => p.id === id)?.name ?? "Product";
  const money = (n: number) => n.toLocaleString("en-AU", { style: "currency", currency: "AUD" });

  async function add() {
    setError(null);
    setBusy(true);
    const { error: e } = await supabase.rpc("add_wo_extra_stock", {
      p_wo: workOrderId, p_part: partId, p_multi: Number(multi) || 0, p_pks: Number(packs) || 0, p_from_stock: fromStock, p_note: note,
    });
    setBusy(false);
    if (e) return setError(/add_wo_extra_stock|schema cache|stock_moved/i.test(e.message) ? "Run migration 0129 in Supabase first." : e.message);
    setMulti(""); setPacks(""); setNote(""); setPartId("");
    router.refresh();
  }
  async function remove(id: string) {
    setBusy(true);
    const { error: e } = await supabase.rpc("delete_wo_stock_return", { p_id: id });
    setBusy(false);
    if (e) return setError(e.message);
    router.refresh();
  }

  if (parts.length === 0) return null;
  const total = rows.reduce((a, r) => a + r.cost, 0);
  return (
    <section className="mx-auto mt-6 max-w-5xl rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 print:hidden">
      <h2 className="text-base font-bold">Extra stock used</h2>
      <p className="mt-0.5 text-xs text-[var(--muted)]">
        Packs used on this job on top of what was ordered or picked, e.g. the contractor ran short. They add to the job&apos;s material cost
        (and come off stock if taken from our warehouse). <b>Contractor pay doesn&apos;t change</b>: it comes from the work order m².
      </p>
      {!available && <p className="mt-2 text-xs text-amber-700">Run migration 0129 in Supabase to switch this on.</p>}
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="flex min-w-[16rem] flex-1 flex-col gap-1 text-xs">Product
          <select className="rounded-lg border border-[var(--border)] px-2 py-1.5 text-sm" value={partId} onChange={(e) => setPartId(e.target.value)}>
            <option value="">Choose a product…</option>
            {parts.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs">Multis
          <input type="number" min="0" step="1" className="w-20 rounded-lg border border-[var(--border)] px-2 py-1.5 text-sm" value={multi} onChange={(e) => setMulti(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-xs">Loose packs
          <input type="number" min="0" step="1" className="w-24 rounded-lg border border-[var(--border)] px-2 py-1.5 text-sm" value={packs} onChange={(e) => setPacks(e.target.value)} />
        </label>
        <label className="flex min-w-[10rem] flex-1 flex-col gap-1 text-xs">Note (optional)
          <input className="rounded-lg border border-[var(--border)] px-2 py-1.5 text-sm" placeholder="e.g. contractor ran short" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <label className="flex items-center gap-1.5 pb-2 text-xs"><input type="checkbox" checked={fromStock} onChange={(e) => setFromStock(e.target.checked)} />Taken from our warehouse</label>
        <button type="button" disabled={busy || !partId || !available} onClick={add} className="rounded-lg bg-[var(--brand-gold)] px-4 py-2 text-sm font-semibold text-[#201f1c] disabled:opacity-50">Add extra used</button>
      </div>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      {rows.length > 0 && (
        <>
          <ul className="mt-3 divide-y divide-[var(--border)] text-sm">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span>
                  {nameOf(r.part_id)} — <b>{[r.multi ? `${r.multi} multi` : "", r.packs ? `${r.packs} pack${r.packs === 1 ? "" : "s"}` : ""].filter(Boolean).join(" + ")}</b>
                  <span className="ml-2 tabular-nums">{money(r.cost)}</span>
                  <span className="ml-2 rounded bg-black/[0.06] px-1.5 py-0.5 text-[11px] text-[var(--muted)]">{r.stock_moved ? "off warehouse stock" : "not from our stock"}</span>
                  {r.note && <span className="ml-2 text-[var(--muted)]">{r.note}</span>}
                  <span className="ml-2 text-xs text-[var(--muted)]">{new Date(r.created_at).toLocaleDateString("en-AU")}</span>
                </span>
                <button type="button" disabled={busy} onClick={() => remove(r.id)} className="text-xs text-[var(--muted)] underline hover:text-red-600">Undo</button>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-[var(--muted)]">Adds {money(total)} ex GST to this job&apos;s material cost.</p>
        </>
      )}
    </section>
  );
}
