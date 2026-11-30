"use client";
import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { docNo, fmtDate, money } from "@/lib/invoices";
import { BUCKET_LABELS, emptyAgeing, type Ageing, type Bucket } from "@/lib/statements";
import type { AgeingCustomer } from "@/lib/ageingServer";

const KEYS: Bucket[] = ["current", "d1_30", "d31_60", "d61"];
type SortKey = "name" | "total" | "d61" | "oldest";

const pct = (n: number, of: number) => (Math.abs(of) > 0.005 ? `${((n / of) * 100).toFixed(1)}%` : "—");
const cell = (n: number) => (Math.abs(n) > 0.005 ? money(n) : "—");

function sum(list: AgeingCustomer[]): Ageing {
  const t = emptyAgeing();
  for (const c of list) for (const k of [...KEYS, "total"] as const) t[k] = Math.round((t[k] + c.ageing[k]) * 100) / 100;
  return t;
}

export default function AgeingReportView({ customers, date, error }: { customers: AgeingCustomer[]; date: string; error: string | null }) {
  const router = useRouter();
  const [holdersOnly, setHoldersOnly] = useState(false);
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("total");
  const [open, setOpen] = useState<Set<string>>(new Set());

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = customers.filter((c) => (!holdersOnly || c.accountHolder) && (!overdueOnly || c.oldestDays > 0) && (!s || c.name.toLowerCase().includes(s)));
    const by: Record<SortKey, (a: AgeingCustomer, b: AgeingCustomer) => number> = {
      name: (a, b) => a.name.localeCompare(b.name),
      total: (a, b) => b.ageing.total - a.ageing.total,
      d61: (a, b) => b.ageing.d61 - a.ageing.d61 || b.ageing.d31_60 - a.ageing.d31_60,
      oldest: (a, b) => b.oldestDays - a.oldestDays,
    };
    return [...list].sort(by[sort]);
  }, [customers, holdersOnly, overdueOnly, q, sort]);
  const totals = useMemo(() => sum(shown), [shown]);
  const overdue = totals.d1_30 + totals.d31_60 + totals.d61;
  const invoiceCount = shown.reduce((n, c) => n + c.rows.length, 0);

  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allOpen = shown.length > 0 && shown.every((c) => open.has(c.id));
  const pdfQuery = (detail: boolean) => `date=${date}${detail ? "&detail=1" : ""}${holdersOnly ? "&holders=1" : ""}${overdueOnly ? "&overdue=1" : ""}`;

  function exportCsv() {
    const esc = (v: string | number) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [["Customer", "Terms", "Invoice", "Invoice date", "Due date", "Days overdue", "PO / details", "Current", "1-30", "31-60", "61+", "Balance"].join(",")];
    for (const c of shown) {
      for (const r of c.rows) {
        const b = KEYS.map((k) => (r.bucket === k ? r.balance.toFixed(2) : ""));
        lines.push([c.name, c.terms, docNo(r.invoice as any), r.invoice.invoice_date, r.due, Math.max(0, r.daysOverdue), r.invoice.customer_po || r.invoice.description || "", ...b, r.balance.toFixed(2)].map(esc).join(","));
      }
    }
    lines.push(["TOTAL", "", "", "", "", "", "", ...KEYS.map((k) => totals[k].toFixed(2)), totals.total.toFixed(2)].map(esc).join(","));
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `Aged-Receivables-${date}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const th = "px-3 py-2 text-right text-xs font-medium uppercase text-[var(--muted)]";
  const sortBtn = (k: SortKey, label: string) => (
    <button onClick={() => setSort(k)} className={`rounded-md px-2 py-1 ${sort === k ? "bg-accent text-white" : "text-[var(--muted)]"}`}>{label}</button>
  );

  return (
    <div>
      <Link href={`/dashboard/statements?date=${date}`} className="text-sm text-accent">← Statements</Link>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Ageing report</h1>
          <p className="mt-1 text-sm text-[var(--muted)]">Everything customers owe as at the date, aged by days past the invoice due date (inc GST). Same figures as the statements.</p>
        </div>
        <label className="text-sm">
          <span className="mr-2 text-[var(--muted)]">As at</span>
          <input type="date" value={date} onChange={(e) => e.target.value && router.push(`/dashboard/statements/ageing?date=${e.target.value}`)} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1" />
        </label>
      </div>

      {error && <p className="mt-4 rounded-lg bg-[#fde8e8] p-3 text-sm text-[#b91c1c]">{error}</p>}

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Tile label="Total owing" value={money(totals.total)} sub={`${shown.length} customers · ${invoiceCount} invoices`} strong />
        {KEYS.map((k) => (
          <Tile key={k} label={BUCKET_LABELS[k]} value={money(totals[k])} sub={pct(totals[k], totals.total)} warn={k === "d61" && totals.d61 > 0.005} />
        ))}
        <Tile label="Overdue" value={money(overdue)} sub={pct(overdue, totals.total)} />
      </div>

      {totals.total > 0.005 && (
        <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-[var(--border)]" title="Share of total owing by age">
          {KEYS.map((k, i) => {
            const w = Math.max(0, (totals[k] / totals.total) * 100);
            const colours = ["#16a34a", "#eab308", "#f97316", "#dc2626"];
            return w > 0 ? <div key={k} style={{ width: `${w}%`, background: colours[i] }} title={`${BUCKET_LABELS[k]}: ${money(totals[k])}`} /> : null;
          })}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search customer" className="w-48 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5" />
        <label className="flex items-center gap-2"><input type="checkbox" checked={holdersOnly} onChange={(e) => setHoldersOnly(e.target.checked)} /> Account holders only</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} /> Overdue only</label>
        <span className="flex items-center gap-1"><span className="text-[var(--muted)]">Sort</span>{sortBtn("total", "Total")}{sortBtn("d61", "Oldest debt")}{sortBtn("oldest", "Days overdue")}{sortBtn("name", "A–Z")}</span>
        <span className="ml-auto flex flex-wrap gap-2">
          <a href={`/api/statements/ageing/pdf?${pdfQuery(false)}`} target="_blank" rel="noreferrer" className="rounded-lg border border-[var(--border)] px-3 py-1.5 font-medium">PDF summary</a>
          <a href={`/api/statements/ageing/pdf?${pdfQuery(true)}`} target="_blank" rel="noreferrer" className="rounded-lg border border-[var(--border)] px-3 py-1.5 font-medium">PDF with invoices</a>
          <button onClick={exportCsv} className="rounded-lg border border-[var(--border)] px-3 py-1.5 font-medium">Export CSV</button>
        </span>
      </div>

      <div className="mt-3 overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[var(--border)]">
              <th className="w-8 px-2 py-2">
                <button title={allOpen ? "Collapse all" : "Expand all"} onClick={() => setOpen(allOpen ? new Set() : new Set(shown.map((c) => c.id)))} className="text-[var(--muted)]">{allOpen ? "▾" : "▸"}</button>
              </th>
              <th className="px-3 py-2 text-left text-xs font-medium uppercase text-[var(--muted)]">Customer</th>
              <th className={th}>Current</th><th className={th}>1–30</th><th className={th}>31–60</th><th className={th}>61+</th><th className={th}>Total</th><th className={th}>Oldest</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan={8} className="px-3 py-6 text-center text-[var(--muted)]">No outstanding balances as at {fmtDate(date)}.</td></tr>}
            {shown.map((c) => {
              const isOpen = open.has(c.id);
              return (
                <Fragment key={c.id}>
                  <tr className="cursor-pointer border-b border-[var(--border)] hover:bg-[var(--bg)]" onClick={() => toggle(c.id)}>
                    <td className="px-2 py-2 text-center text-[var(--muted)]">{isOpen ? "▾" : "▸"}</td>
                    <td className="px-3 py-2">
                      <span className="font-medium">{c.name}</span>
                      <div className="text-xs text-[var(--muted)]">{[c.terms, c.accountHolder ? "account holder" : "", `${c.rows.length} invoice${c.rows.length === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{cell(c.ageing.current)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{cell(c.ageing.d1_30)}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${c.ageing.d31_60 > 0.005 ? "text-[#c2410c]" : ""}`}>{cell(c.ageing.d31_60)}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${c.ageing.d61 > 0.005 ? "font-semibold text-[#b91c1c]" : ""}`}>{cell(c.ageing.d61)}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{money(c.ageing.total)}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${c.oldestDays > 60 ? "text-[#b91c1c]" : "text-[var(--muted)]"}`}>{c.oldestDays > 0 ? `${c.oldestDays}d` : "—"}</td>
                  </tr>
                  {isOpen && (
                    <tr className="border-b border-[var(--border)] bg-[var(--bg)]">
                      <td />
                      <td colSpan={7} className="px-3 pb-3 pt-1">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-left uppercase text-[var(--muted)]">
                              <th className="py-1 pr-2">Invoice</th><th className="py-1 pr-2">Date</th><th className="py-1 pr-2">Due</th><th className="py-1 pr-2 text-right">Days over</th><th className="py-1 pr-2">PO / details</th><th className="py-1 pr-2 text-right">Amount</th><th className="py-1 pr-2 text-right">Paid</th><th className="py-1 text-right">Balance</th>
                            </tr>
                          </thead>
                          <tbody>
                            {c.rows.map((r) => (
                              <tr key={r.invoice.id} className="border-t border-[var(--border)]">
                                <td className="py-1 pr-2"><Link href={`/dashboard/invoices/${r.invoice.id}`} className="text-accent" onClick={(e) => e.stopPropagation()}>{docNo(r.invoice as any)}</Link></td>
                                <td className="py-1 pr-2">{fmtDate(r.invoice.invoice_date)}</td>
                                <td className="py-1 pr-2">{fmtDate(r.due)}</td>
                                <td className={`py-1 pr-2 text-right tabular-nums ${r.daysOverdue > 60 ? "font-semibold text-[#b91c1c]" : r.daysOverdue > 0 ? "text-[#c2410c]" : "text-[var(--muted)]"}`}>{r.daysOverdue > 0 ? r.daysOverdue : "—"}</td>
                                <td className="py-1 pr-2">{r.invoice.customer_po || r.invoice.description || ""}</td>
                                <td className="py-1 pr-2 text-right tabular-nums">{money(r.invoice.total)}</td>
                                <td className="py-1 pr-2 text-right tabular-nums">{r.paid ? money(r.paid) : "—"}</td>
                                <td className="py-1 text-right font-semibold tabular-nums">{money(r.balance)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        <div className="mt-2 flex flex-wrap gap-3 text-xs">
                          <Link href={`/dashboard/statements/${c.id}?date=${date}`} className="font-medium text-accent">Open statement →</Link>
                          {c.email && <a href={`mailto:${c.email}`} className="text-[var(--muted)]">{c.email}</a>}
                          {c.phone && <a href={`tel:${c.phone}`} className="text-[var(--muted)]">{c.phone}</a>}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
          {shown.length > 0 && (
            <tfoot>
              <tr className="border-t-2 border-[var(--border)] font-semibold">
                <td />
                <td className="px-3 py-2">Total</td>
                {KEYS.map((k) => <td key={k} className="px-3 py-2 text-right tabular-nums">{money(totals[k])}</td>)}
                <td className="px-3 py-2 text-right tabular-nums">{money(totals.total)}</td>
                <td />
              </tr>
              <tr className="text-xs text-[var(--muted)]">
                <td />
                <td className="px-3 pb-2">% of total</td>
                {KEYS.map((k) => <td key={k} className="px-3 pb-2 text-right tabular-nums">{pct(totals[k], totals.total)}</td>)}
                <td className="px-3 pb-2 text-right">100%</td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

function Tile({ label, value, sub, strong, warn }: { label: string; value: string; sub?: string; strong?: boolean; warn?: boolean }) {
  return (
    <div className={`rounded-xl border p-3 ${warn ? "border-[#fca5a5] bg-[#fef2f2]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
      <p className="text-xs uppercase text-[var(--muted)]">{label}</p>
      <p className={`tabular-nums ${strong ? "text-2xl font-bold" : "text-lg font-semibold"} ${warn ? "text-[#b91c1c]" : ""}`}>{value}</p>
      {sub && <p className="text-xs text-[var(--muted)]">{sub}</p>}
    </div>
  );
}
