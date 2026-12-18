"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { logAudit } from "@/lib/audit";
import { todayAU } from "@/lib/dates";
import { discountOf, fmtDateAU, fmtPct, quoteIsCurrent, quoteRefText, type SupplierQuote } from "@/lib/supplierQuotes";

type Part = { id: string; code: string | null; name: string; supplier_id: string | null; pack_cost_ex_gst: number };
type PriceRow = { part_id: string; list_price: string; quote_price: string };
type QuoteRow = SupplierQuote & { supplier_quote_prices: { part_id: string; list_price: number | null; quote_price: number }[] };

const inputCls = "rounded-lg border border-[var(--border)] px-3 py-2 text-sm";
const money = (n: number) => n.toLocaleString("en-AU", { style: "currency", currency: "AUD" });
const emptyHeader = { supplier_id: "", quote_number: "", reference: "", quote_date: "", valid_to: "", notes: "" };

/** Supplier price quotes ("pricing support"): the special pack prices a supplier has agreed under a quote number.
 *  Purchase orders to that supplier can be placed under a quote, which costs the lines at these prices and prints the
 *  quote number on the PO. */
export default function SupplierQuotesManager({
  suppliers,
  parts,
  quotes,
  needsMigration,
}: {
  suppliers: { id: string; name: string }[];
  parts: Part[];
  quotes: QuoteRow[];
  needsMigration: boolean;
}) {
  const supabase = createClient();
  const router = useRouter();
  const today = todayAU();
  const supplierName = useMemo(() => Object.fromEntries(suppliers.map((s) => [s.id, s.name])), [suppliers]);
  const partById = useMemo(() => Object.fromEntries(parts.map((p) => [p.id, p])), [parts]);

  const [editingId, setEditingId] = useState<string | null>(null); // "new" for a new quote
  const [header, setHeader] = useState(emptyHeader);
  const [rows, setRows] = useState<PriceRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showOld, setShowOld] = useState(false);

  const supplierParts = parts.filter((p) => p.supplier_id === header.supplier_id);

  function open(q: QuoteRow | null) {
    setError(null);
    if (!q) {
      setEditingId("new");
      setHeader({ ...emptyHeader, quote_date: today });
      setRows([]);
      return;
    }
    setEditingId(q.id);
    setHeader({
      supplier_id: q.supplier_id,
      quote_number: q.quote_number,
      reference: q.reference || "",
      quote_date: q.quote_date || "",
      valid_to: q.valid_to || "",
      notes: q.notes || "",
    });
    setRows(
      q.supplier_quote_prices
        .map((p) => ({ part_id: p.part_id, list_price: p.list_price == null ? "" : String(Number(p.list_price)), quote_price: String(Number(p.quote_price)) }))
        .sort((a, b) => (partById[a.part_id]?.name || "").localeCompare(partById[b.part_id]?.name || ""))
    );
  }

  function addRow() {
    const used = new Set(rows.map((r) => r.part_id));
    const next = supplierParts.find((p) => !used.has(p.id));
    setRows((r) => [...r, { part_id: next?.id || "", list_price: next ? String(Number(next.pack_cost_ex_gst) || "") : "", quote_price: "" }]);
  }

  function setRow(i: number, patch: Partial<PriceRow>) {
    setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  }

  async function save() {
    setError(null);
    if (!header.supplier_id) return setError("Choose the supplier.");
    if (!header.quote_number.trim()) return setError("Enter the supplier's quote number.");
    const clean = rows.filter((r) => r.part_id && Number(r.quote_price) > 0);
    const dup = clean.find((r, i) => clean.findIndex((x) => x.part_id === r.part_id) !== i);
    if (dup) return setError(`${partById[dup.part_id]?.name || "A product"} is listed twice.`);
    setSaving(true);
    const payload = {
      supplier_id: header.supplier_id,
      quote_number: header.quote_number.trim(),
      reference: header.reference.trim() || null,
      quote_date: header.quote_date || null,
      valid_to: header.valid_to || null,
      notes: header.notes.trim() || null,
    };
    let id = editingId !== "new" ? editingId : null;
    if (id) {
      const { error: e } = await supabase.from("supplier_price_quotes").update(payload).eq("id", id);
      if (e) {
        setSaving(false);
        return setError(e.message);
      }
      await supabase.from("supplier_quote_prices").delete().eq("quote_id", id);
    } else {
      const { data, error: e } = await supabase.from("supplier_price_quotes").insert(payload).select("id").single();
      if (e || !data) {
        setSaving(false);
        return setError(e?.message || "Couldn't save the quote.");
      }
      id = data.id as string;
    }
    if (clean.length) {
      const { error: e } = await supabase.from("supplier_quote_prices").insert(
        clean.map((r) => ({ quote_id: id, part_id: r.part_id, list_price: r.list_price === "" ? null : Number(r.list_price), quote_price: Number(r.quote_price) }))
      );
      if (e) {
        setSaving(false);
        return setError(e.message);
      }
    }
    logAudit(supabase, { eventType: editingId === "new" ? "create" : "update", entityType: "supplier_price_quote", entityId: id!, entityLabel: quoteRefText(payload) });
    setSaving(false);
    setEditingId(null);
    router.refresh();
  }

  async function toggleArchive(q: QuoteRow) {
    if (!q.archived && !confirm(`Archive ${quoteRefText(q)}? New purchase orders won't offer it. Existing orders keep their prices.`)) return;
    await supabase.from("supplier_price_quotes").update({ archived: !q.archived }).eq("id", q.id);
    router.refresh();
  }

  const visible = quotes.filter((q) => showOld || quoteIsCurrent(q, today));

  if (needsMigration) {
    return (
      <div>
        <h1 className="text-2xl font-bold">Supplier pricing</h1>
        <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Run <code>supabase/migrations/0131_supplier_quote_pricing.sql</code> in the Supabase SQL Editor to turn on supplier quotes.
        </div>
      </div>
    );
  }

  return (
    <div>
      <Link href="/dashboard/suppliers" className="text-sm text-[var(--muted)] hover:underline">
        &larr; Suppliers
      </Link>
      <div className="mt-1 flex items-center justify-between">
        <h1 className="text-2xl font-bold">Supplier pricing</h1>
        {editingId === null && (
          <button onClick={() => open(null)} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white">
            Add supplier quote
          </button>
        )}
      </div>
      <p className="mt-1 max-w-3xl text-sm text-[var(--muted)]">
        Special pack prices a supplier has agreed under a quote number. A purchase order to that supplier can be placed under the quote: its lines
        are costed at these prices and the quote number prints on the PO, so the supplier charges them.
      </p>

      {error && <div className="mt-4 rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-900">{error}</div>}

      {editingId !== null ? (
        <div className="mt-5 rounded-xl border border-[var(--border)] p-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-sm">
              Supplier
              <select className={inputCls} value={header.supplier_id} onChange={(e) => setHeader({ ...header, supplier_id: e.target.value })}>
                <option value="">Select supplier…</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Quote number
              <input className={inputCls} value={header.quote_number} onChange={(e) => setHeader({ ...header, quote_number: e.target.value })} placeholder="e.g. 20080425" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Customer reference
              <input className={inputCls} value={header.reference} onChange={(e) => setHeader({ ...header, reference: e.target.value })} placeholder="e.g. Maple Living prices" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Quote date
              <input type="date" className={inputCls} value={header.quote_date} onChange={(e) => setHeader({ ...header, quote_date: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Valid to
              <input type="date" className={inputCls} value={header.valid_to} onChange={(e) => setHeader({ ...header, valid_to: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Notes
              <input className={inputCls} value={header.notes} onChange={(e) => setHeader({ ...header, notes: e.target.value })} />
            </label>
          </div>

          <div className="mt-5 flex items-center justify-between">
            <h2 className="font-bold">Quoted prices (per pack, ex GST)</h2>
            <button onClick={addRow} disabled={!header.supplier_id} className="text-sm text-accent hover:underline disabled:opacity-50">
              + Add product
            </button>
          </div>
          <div className="mt-2 overflow-x-auto rounded-xl border border-[var(--border)]">
            <table className="w-full whitespace-nowrap text-sm">
              <thead className="bg-[#f2f0ec] text-left text-xs uppercase text-[var(--muted)]">
                <tr>
                  <th className="px-3 py-2">Product</th>
                  <th className="px-3 py-2 text-right">List price</th>
                  <th className="px-3 py-2 text-right">Quote price</th>
                  <th className="px-3 py-2 text-right">Discount</th>
                  <th className="px-3 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const d = discountOf(Number(r.list_price), Number(r.quote_price));
                  return (
                    <tr key={i} className="border-t border-[var(--border)]">
                      <td className="px-3 py-2">
                        <select
                          className="w-full min-w-[18rem] rounded-lg border border-[var(--border)] px-2 py-1.5"
                          value={r.part_id}
                          onChange={(e) => {
                            const p = partById[e.target.value];
                            setRow(i, { part_id: e.target.value, ...(p && !r.list_price ? { list_price: String(Number(p.pack_cost_ex_gst) || "") } : {}) });
                          }}
                        >
                          <option value="">Select product…</option>
                          {supplierParts.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.code ? `${p.code} — ${p.name}` : p.name}
                            </option>
                          ))}
                          {r.part_id && !supplierParts.some((p) => p.id === r.part_id) && partById[r.part_id] && (
                            <option value={r.part_id}>{partById[r.part_id].name} (other supplier)</option>
                          )}
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <input type="number" step="0.01" className="w-28 rounded-lg border border-[var(--border)] px-2 py-1.5 text-right" value={r.list_price} onChange={(e) => setRow(i, { list_price: e.target.value })} />
                      </td>
                      <td className="px-3 py-2">
                        <input type="number" step="0.01" className="w-28 rounded-lg border border-[var(--border)] px-2 py-1.5 text-right font-semibold" value={r.quote_price} onChange={(e) => setRow(i, { quote_price: e.target.value })} />
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-green-700">{d ? `${money(d.amount)} · ${fmtPct(d.pct)}` : "—"}</td>
                      <td className="px-3 py-2 text-right">
                        <button onClick={() => setRows((x) => x.filter((_, j) => j !== i))} className="text-[var(--muted)] hover:underline">
                          Remove
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-[var(--muted)]">
                      {header.supplier_id ? "No products yet — add the ones on the supplier's quote." : "Choose the supplier first."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex justify-end gap-3">
            <button onClick={() => setEditingId(null)} className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm">
              Cancel
            </button>
            <button onClick={save} disabled={saving} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
              {saving ? "Saving…" : "Save quote"}
            </button>
          </div>
        </div>
      ) : (
        <>
          <button onClick={() => setShowOld((v) => !v)} className="mt-4 text-sm text-[var(--muted)] underline">
            {showOld ? "Hide expired and archived" : "Show expired and archived"}
          </button>
          <div className="mt-3 overflow-x-auto rounded-xl border border-[var(--border)]">
            <table className="w-full text-sm">
              <thead className="bg-[#f2f0ec] text-left text-xs uppercase text-[var(--muted)]">
                <tr>
                  <th className="px-3 py-2">Supplier</th>
                  <th className="px-3 py-2">Quote</th>
                  <th className="px-3 py-2">Quoted</th>
                  <th className="px-3 py-2">Valid to</th>
                  <th className="px-3 py-2 text-right">Products</th>
                  <th className="px-3 py-2 text-right">Avg discount</th>
                  <th className="px-3 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {visible.map((q) => {
                  const ds = q.supplier_quote_prices.map((p) => discountOf(p.list_price, p.quote_price)).filter(Boolean) as { pct: number }[];
                  const avg = ds.length ? ds.reduce((s, d) => s + d.pct, 0) / ds.length : null;
                  const current = quoteIsCurrent(q, today);
                  return (
                    <tr key={q.id} className="border-t border-[var(--border)]">
                      <td className="px-3 py-2">{supplierName[q.supplier_id] || "—"}</td>
                      <td className="px-3 py-2 font-medium">{quoteRefText(q)}</td>
                      <td className="px-3 py-2">{fmtDateAU(q.quote_date) || "—"}</td>
                      <td className="px-3 py-2">
                        {q.valid_to ? fmtDateAU(q.valid_to) : "No expiry"}
                        {q.archived ? (
                          <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs">Archived</span>
                        ) : !current ? (
                          <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-800">Expired</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 text-right">{q.supplier_quote_prices.length}</td>
                      <td className="px-3 py-2 text-right text-green-700">{avg != null ? fmtPct(avg) : "—"}</td>
                      <td className="px-3 py-2 text-right">
                        <button onClick={() => open(q)} className="mr-3 text-accent hover:underline">
                          Edit
                        </button>
                        <button onClick={() => toggleArchive(q)} className="text-[var(--muted)] hover:underline">
                          {q.archived ? "Restore" : "Archive"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {visible.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-[var(--muted)]">
                      No current supplier quotes.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
