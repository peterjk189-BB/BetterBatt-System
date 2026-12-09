"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { docNo, fmtDate, money, round2 } from "@/lib/invoices";
import { todayAU } from "@/lib/dates";
import { elementToPdf } from "@/lib/elementToPdf";

/**
 * Payments received, split by how they were paid: Cash, Card, Bank transfer (plus Cheque / Other).
 * Reads the payments recorded on invoices (invoice_payments).
 * - A refund ("Refund – Card") counts as a negative under its own method.
 * - "Credit note" / "Applied to invoice" rows only move credit between invoices (no money changes hands),
 *   so they are left out of the totals.
 */

type PayRow = {
  id: string;
  paid_on: string;
  amount: number;
  method: string | null;
  reference: string | null;
  invoice_id: string;
  invoices: {
    invoice_number: number;
    kind: string | null;
    total: number | null;
    customers: { name: string } | null;
  } | null;
};

const MAIN = ["Cash", "Card", "Bank transfer"] as const;
const ORDER = ["Cash", "Card", "Bank transfer", "Cheque", "Other"];
const NOT_MONEY = new Set(["Credit note", "Applied to invoice"]);

/** "Refund – Card" → Card; blank → Other. */
function methodOf(m: string | null): string {
  const s = (m || "").trim();
  if (!s) return "Other";
  const base = s.replace(/^Refund\s*[–-]\s*/i, "");
  const hit = ORDER.find((o) => o.toLowerCase() === base.toLowerCase());
  return hit || "Other";
}

type Preset = "today" | "week" | "lastweek" | "month" | "lastmonth" | "fy" | "custom";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parse = (s: string) => new Date(s + "T00:00:00");
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monday = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));

function rangeFor(p: Preset, cs: string, ce: string): { start: string; end: string } {
  const today = parse(todayAU());
  const y = today.getFullYear();
  const m = today.getMonth();
  switch (p) {
    case "today":
      return { start: iso(today), end: iso(today) };
    case "week": {
      const mon = monday(today);
      return { start: iso(mon), end: iso(addDays(mon, 6)) };
    }
    case "lastweek": {
      const mon = addDays(monday(today), -7);
      return { start: iso(mon), end: iso(addDays(mon, 6)) };
    }
    case "lastmonth":
      return { start: iso(new Date(y, m - 1, 1)), end: iso(new Date(y, m, 0)) };
    case "fy": {
      // Australian financial year, 1 July to 30 June.
      const fyStart = m >= 6 ? y : y - 1;
      return { start: `${fyStart}-07-01`, end: `${fyStart + 1}-06-30` };
    }
    case "custom":
      return { start: cs || iso(today), end: ce || iso(today) };
    default:
      return { start: iso(new Date(y, m, 1)), end: iso(new Date(y, m + 1, 0)) };
  }
}

export default function PaymentsReport() {
  const supabase = useMemo(() => createClient(), []);
  const [preset, setPreset] = useState<Preset>("week");
  const [cs, setCs] = useState("");
  const [ce, setCe] = useState("");
  const [group, setGroup] = useState<"day" | "week" | "month">("day");
  const [methodFilter, setMethodFilter] = useState<string>("");
  const [rows, setRows] = useState<PayRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const printRef = useRef<HTMLDivElement>(null);

  const { start, end } = rangeFor(preset, cs, ce);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      const out: PayRow[] = [];
      for (let from = 0; ; from += 1000) {
        const r: any = await supabase
          .from("invoice_payments")
          .select("id, paid_on, amount, method, reference, invoice_id, invoices(invoice_number, kind, total, customers(name))")
          .gte("paid_on", start)
          .lte("paid_on", end)
          .order("paid_on", { ascending: true })
          .order("id", { ascending: true })
          .range(from, from + 999);
        if (r.error) {
          if (!cancelled) {
            setError(r.error.message);
            setLoading(false);
          }
          return;
        }
        out.push(...((r.data ?? []) as PayRow[]));
        if ((r.data ?? []).length < 1000) break;
      }
      if (!cancelled) {
        setRows(out);
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, start, end]);

  // Real money only (credit applications left out).
  const money_rows = useMemo(() => rows.filter((r) => !NOT_MONEY.has((r.method || "").trim())), [rows]);

  const totals = useMemo(() => {
    const t = new Map<string, { amount: number; count: number; refunds: number }>();
    for (const o of ORDER) t.set(o, { amount: 0, count: 0, refunds: 0 });
    for (const r of money_rows) {
      const m = methodOf(r.method);
      const x = t.get(m)!;
      const a = Number(r.amount) || 0;
      x.amount = round2(x.amount + a);
      x.count += 1;
      if (a < 0) x.refunds = round2(x.refunds + a);
    }
    return t;
  }, [money_rows]);
  const grand = round2(Array.from(totals.values()).reduce((s, x) => s + x.amount, 0));
  const shownMethods = ORDER.filter((o) => (MAIN as readonly string[]).includes(o) || (totals.get(o)?.count ?? 0) > 0);

  // Breakdown by day / week / month.
  const periods = useMemo(() => {
    const map = new Map<string, { label: string; by: Map<string, number>; total: number }>();
    for (const r of money_rows) {
      const d = parse(r.paid_on);
      let key: string;
      let label: string;
      if (group === "day") {
        key = r.paid_on;
        label = d.toLocaleDateString("en-AU", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });
      } else if (group === "week") {
        const mon = monday(d);
        key = iso(mon);
        label = `Week of ${mon.toLocaleDateString("en-AU")}`;
      } else {
        key = iso(new Date(d.getFullYear(), d.getMonth(), 1));
        label = d.toLocaleDateString("en-AU", { month: "long", year: "numeric" });
      }
      if (!map.has(key)) map.set(key, { label, by: new Map(), total: 0 });
      const p = map.get(key)!;
      const m = methodOf(r.method);
      const a = Number(r.amount) || 0;
      p.by.set(m, round2((p.by.get(m) || 0) + a));
      p.total = round2(p.total + a);
    }
    return Array.from(map.entries())
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([, v]) => v);
  }, [money_rows, group]);

  const detail = useMemo(
    () => money_rows.filter((r) => !methodFilter || methodOf(r.method) === methodFilter),
    [money_rows, methodFilter]
  );
  const detailTotal = round2(detail.reduce((s, r) => s + (Number(r.amount) || 0), 0));

  const rangeLabel = `${fmtDate(start)} to ${fmtDate(end)}`;

  function exportCsv() {
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const lines = ["Date,Method,Invoice,Customer,Reference,Amount"];
    for (const r of detail) {
      lines.push(
        [
          r.paid_on,
          r.method || "",
          r.invoices ? docNo(r.invoices as any) : "",
          r.invoices?.customers?.name || "",
          r.reference || "",
          (Number(r.amount) || 0).toFixed(2),
        ]
          .map((v) => esc(String(v)))
          .join(",")
      );
    }
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `payments-${methodFilter ? methodFilter.toLowerCase().replace(/\s+/g, "-") + "-" : ""}${start}-to-${end}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function exportPdf() {
    if (!printRef.current) return;
    setBusy(true);
    try {
      await elementToPdf(printRef.current, `payments-by-method-${start}-to-${end}.pdf`, "portrait");
    } finally {
      setBusy(false);
    }
  }

  const btn = (p: Preset, label: string) => (
    <button
      key={p}
      onClick={() => setPreset(p)}
      className={`rounded-lg px-3 py-1.5 text-sm ${preset === p ? "bg-accent text-white" : "border border-[var(--border)] text-[var(--muted)]"}`}
    >
      {label}
    </button>
  );
  const seg = (g: "day" | "week" | "month", label: string) => (
    <button
      key={g}
      onClick={() => setGroup(g)}
      className="rounded-lg px-3 py-1 text-xs"
      style={group === g ? { backgroundColor: "#201f1c", color: "#ffffff" } : { border: "1px solid #d8d5cd", color: "#6b6862" }}
    >
      {label}
    </button>
  );

  const MUTED = "#6b6862";
  const LINE = "#dedbd2";
  const th = "px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide";
  const td = "px-3 py-2";
  const cellMoney = (n: number | undefined) => (n ? money(n) : <span style={{ color: MUTED }}>—</span>);

  return (
    <div>
      <p className="mt-1 text-sm text-[var(--muted)]">
        Payments recorded on invoices, split by how the customer paid (cash, card, bank transfer). Use it to match the cash you bank and the card
        and transfer amounts against the bank statement. Amounts are as received (inc GST). Refunds show as negatives under their method; credit
        notes applied to invoices aren&apos;t money received, so they are left out.
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {btn("today", "Today")}
        {btn("week", "This week")}
        {btn("lastweek", "Last week")}
        {btn("month", "This month")}
        {btn("lastmonth", "Last month")}
        {btn("fy", "This financial year")}
        {btn("custom", "Custom range")}
        {preset === "custom" && (
          <span className="flex items-center gap-2">
            <input type="date" value={cs} onChange={(e) => setCs(e.target.value)} className="rounded-lg border border-[var(--border)] px-2 py-1 text-sm" />
            <span className="text-[var(--muted)]">to</span>
            <input type="date" value={ce} onChange={(e) => setCe(e.target.value)} className="rounded-lg border border-[var(--border)] px-2 py-1 text-sm" />
          </span>
        )}
        <span className="ml-auto flex gap-2">
          <button onClick={exportCsv} disabled={loading} className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm disabled:opacity-60">
            Export CSV
          </button>
          <button onClick={exportPdf} disabled={loading || busy} className="rounded-lg bg-[#201f1c] px-3 py-1.5 text-sm font-medium text-white disabled:opacity-60">
            {busy ? "Making PDF…" : "Download PDF"}
          </button>
        </span>
      </div>

      {error && <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">Couldn&apos;t load payments: {error}</p>}

      <div ref={printRef} className="paper-sheet mt-4 rounded-xl border bg-white p-5" style={{ color: "#201f1c", borderColor: "#d8d5cd" }}>
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-lg font-semibold">Payments received by method</h2>
          <span className="text-sm" style={{ color: MUTED }}>{rangeLabel}</span>
        </div>

        {/* Method tiles; click one to filter the list below. */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-pdf-keep>
          {shownMethods.map((m) => {
            const t = totals.get(m)!;
            const active = methodFilter === m;
            return (
              <button
                key={m}
                onClick={() => setMethodFilter(active ? "" : m)}
                className="rounded-xl p-3 text-left"
                style={{ border: `1px solid ${active ? "#201f1c" : LINE}`, backgroundColor: active ? "#ecebe6" : "#f6f5f1" }}
                title={active ? "Show all methods" : `Show only ${m}`}
              >
                <p className="text-xs" style={{ color: MUTED }}>{m === "Cash" ? "Cash (to deposit)" : m}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{loading ? "…" : money(t.amount)}</p>
                <p className="text-xs" style={{ color: MUTED }}>
                  {t.count} payment{t.count === 1 ? "" : "s"}
                  {t.refunds < 0 ? ` · incl. ${money(t.refunds)} refunds` : ""}
                </p>
              </button>
            );
          })}
          <div className="rounded-xl p-3" style={{ border: `1px solid #201f1c`, backgroundColor: "#201f1c", color: "#fff" }}>
            <p className="text-xs opacity-80">Total received</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">{loading ? "…" : money(grand)}</p>
            <p className="text-xs opacity-80">{money_rows.length} payments</p>
          </div>
        </div>

        {/* Breakdown */}
        <div className="mt-6 flex items-center gap-2" data-pdf-keep="next">
          <h3 className="text-sm font-semibold">By {group}</h3>
          <span className="flex gap-1" data-html2canvas-ignore>
            {seg("day", "Day")}
            {seg("week", "Week")}
            {seg("month", "Month")}
          </span>
        </div>
        <div className="mt-2 overflow-x-auto rounded-xl" style={{ border: `1px solid ${LINE}` }}>
          <table className="w-full text-sm">
            <thead style={{ backgroundColor: "#f2f0ec", color: MUTED }}>
              <tr>
                <th className={th}>{group === "day" ? "Date" : group === "week" ? "Week" : "Month"}</th>
                {shownMethods.map((m) => (
                  <th key={m} className={`${th} text-right`}>{m}</th>
                ))}
                <th className={`${th} text-right`}>Total</th>
              </tr>
            </thead>
            <tbody>
              {periods.map((p) => (
                <tr key={p.label} style={{ borderTop: `1px solid ${LINE}` }}>
                  <td className={`${td} font-medium`}>{p.label}</td>
                  {shownMethods.map((m) => (
                    <td key={m} className={`${td} text-right tabular-nums`}>{cellMoney(p.by.get(m))}</td>
                  ))}
                  <td className={`${td} text-right font-semibold tabular-nums`}>{money(p.total)}</td>
                </tr>
              ))}
              {!loading && periods.length === 0 && (
                <tr>
                  <td colSpan={shownMethods.length + 2} className="px-4 py-8 text-center" style={{ color: MUTED }}>
                    No payments recorded in this period.
                  </td>
                </tr>
              )}
              {periods.length > 0 && (
                <tr style={{ borderTop: `2px solid #201f1c` }}>
                  <td className={`${td} font-semibold`}>Total</td>
                  {shownMethods.map((m) => (
                    <td key={m} className={`${td} text-right font-semibold tabular-nums`}>{money(totals.get(m)?.amount ?? 0)}</td>
                  ))}
                  <td className={`${td} text-right font-semibold tabular-nums`}>{money(grand)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Every payment */}
        <div className="mt-6 flex flex-wrap items-center gap-2" data-pdf-keep="next">
          <h3 className="text-sm font-semibold">{methodFilter ? `${methodFilter} payments` : "All payments"}</h3>
          <select
            data-html2canvas-ignore
            aria-label="Payment method"
            value={methodFilter}
            onChange={(e) => setMethodFilter(e.target.value)}
            className="rounded-lg border bg-white px-2 py-1 text-xs"
            style={{ borderColor: "#d8d5cd", color: "#201f1c" }}
          >
            <option value="">All methods</option>
            {ORDER.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </div>
        <div className="mt-2 overflow-x-auto rounded-xl" style={{ border: `1px solid ${LINE}` }}>
          <table className="w-full text-sm">
            <thead style={{ backgroundColor: "#f2f0ec", color: MUTED }}>
              <tr>
                <th className={th}>Date</th>
                <th className={th}>Method</th>
                <th className={th}>Invoice</th>
                <th className={th}>Customer</th>
                <th className={th}>Reference</th>
                <th className={`${th} text-right`}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {detail.map((r) => {
                const a = Number(r.amount) || 0;
                return (
                  <Fragment key={r.id}>
                    <tr style={{ borderTop: `1px solid ${LINE}` }}>
                      <td className={`${td} whitespace-nowrap`}>{fmtDate(r.paid_on)}</td>
                      <td className={td}>{r.method || "—"}</td>
                      <td className={`${td} whitespace-nowrap`}>
                        {r.invoices ? (
                          <Link href={`/dashboard/invoices/${r.invoice_id}`} className="underline" style={{ color: "#2563eb" }}>
                            {docNo(r.invoices as any)}
                          </Link>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className={td}>{r.invoices?.customers?.name || "—"}</td>
                      <td className={td} style={{ color: MUTED }}>{r.reference || ""}</td>
                      <td className={`${td} text-right tabular-nums ${a < 0 ? "text-red-700" : ""}`}>{money(a)}</td>
                    </tr>
                  </Fragment>
                );
              })}
              {!loading && detail.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center" style={{ color: MUTED }}>
                    No payments to show.
                  </td>
                </tr>
              )}
              {detail.length > 0 && (
                <tr style={{ borderTop: `2px solid #201f1c` }}>
                  <td colSpan={5} className={`${td} font-semibold`}>Total</td>
                  <td className={`${td} text-right font-semibold tabular-nums`}>{money(detailTotal)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {loading && <p className="mt-3 text-sm" style={{ color: MUTED }}>Loading payments…</p>}
      </div>
    </div>
  );
}
