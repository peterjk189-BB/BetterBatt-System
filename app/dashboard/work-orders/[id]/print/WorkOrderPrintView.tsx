"use client";
import { quoteLabel } from "@/lib/quoteLabel";

import { useRef, useState, useEffect } from "react";
import Link from "next/link";
import { lineRate } from "@/lib/woRate";
import { elementToPdf, pdfFileName } from "@/lib/elementToPdf";
import { woLinePacks } from "@/lib/picking";
import { plural } from "@/lib/units";

type Line = {
  task_date: string | null;
  qty: number;
  note: string | null;
  rate?: number | null;
  parts: { name: string; installer_rate_per_m2?: number; coverage_m2?: number | null; is_stock_item?: boolean | null } | null;
  labour_items: { code: string; description: string; contractor_rate: number } | null;
  subcontractors: { name: string } | null;
  /** Bill-of-materials items for this line (e.g. tape rolls). */
  uses?: { name: string; qty: number; unit: string }[];
};

type WorkOrder = {
  id: string;
  wo_number: string;
  po_number: string | null;
  po_value: number | null;
  entry_date: string | null;
  completed_date: string | null;
  jsa_received: boolean;
  notes: string | null;
  projects: {
    quote_number: number;
    lot_no?: string | null;
    address: string | null;
    suburb: string | null;
    customers: { name: string } | null;
  } | null;
  subcontractors: { name: string; phone: string | null; email: string | null } | null;
  site_supervisor_name?: string | null;
  site_supervisor_phone?: string | null;
  site_supervisor_email?: string | null;
};

function fmtCurrency(n: number) {
  return n.toLocaleString("en-AU", { style: "currency", currency: "AUD" });
}

function fmtDate(d: string | null) {
  if (!d) return "—";
  const date = new Date(d);
  const weekday = date.toLocaleDateString("en-AU", { weekday: "long" });
  return `${weekday}, ${date.toLocaleDateString("en-AU")}`;
}

export default function WorkOrderPrintView({ workOrder, lines }: { workOrder: WorkOrder; lines: Line[] }) {
  const printableRef = useRef<HTMLDivElement>(null);
  const [downloading, setDownloading] = useState(false);

  // The browser's Print / Save as PDF uses the page title as the file name.
  useEffect(() => {
    const prev = document.title;
    document.title = pdfFileName(`Work Order ${workOrder.wo_number}`, workOrder.projects?.customers?.name, [workOrder.projects?.address, workOrder.projects?.suburb].filter(Boolean).join(", ")).replace(/\.pdf$/, "");
    return () => {
      document.title = prev;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function downloadPdf() {
    if (!printableRef.current) return;
    setDownloading(true);
    try {
      await elementToPdf(printableRef.current, pdfFileName(`Work Order ${workOrder.wo_number}`, workOrder.projects?.customers?.name, [workOrder.projects?.address, workOrder.projects?.suburb].filter(Boolean).join(", ")), "landscape");
    } finally {
      setDownloading(false);
    }
  }

  // "Download PDF" from the work order page opens this page with ?download=1 and saves the PDF straight away.
  const autoDone = useRef(false);
  useEffect(() => {
    if (autoDone.current || new URLSearchParams(window.location.search).get("download") !== "1") return;
    autoDone.current = true;
    const t = setTimeout(() => {
      downloadPdf();
    }, 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isDeliveryItem = (name: string | undefined) => /delivery/i.test(name || "");

  const computed = lines
    .filter((l) => !isDeliveryItem(l.parts?.name))
    .map((l) => {
      const rate = lineRate(l.rate, l.labour_items?.contractor_rate, l.parts?.installer_rate_per_m2);
      const cost = (Number(l.qty) || 0) * rate;
      return { ...l, cost };
    });
  const contractorTotal = computed.reduce((s, l) => s + l.cost, 0);

  const siteLine = workOrder.projects
    ? [
        workOrder.projects.lot_no
          ? /^lot\b/i.test(workOrder.projects.lot_no.trim())
            ? workOrder.projects.lot_no.trim()
            : `Lot ${workOrder.projects.lot_no.trim()}`
          : null,
        workOrder.projects.address,
        workOrder.projects.suburb,
      ]
        .filter(Boolean)
        .join(", ")
    : "—";

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2 print:hidden sm:mb-6 sm:gap-3">
        <Link
          href={`/dashboard/work-orders/${workOrder.id}`}
          className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-accent"
        >
          &larr; Back to work order
        </Link>
        <button
          onClick={() => window.print()}
          className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-accent"
        >
          Print
        </button>
        <button
          onClick={downloadPdf}
          disabled={downloading}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
        >
          {downloading ? "Preparing PDF..." : "Download PDF"}
        </button>
        <span className="text-xs text-[var(--muted)]">
          Downloads a PDF file you can email to the contractor.
        </span>
      </div>

      <style jsx global>{`
        @media print {
          @page {
            size: A4 landscape;
          }
        }
      `}</style>

      <div
        ref={printableRef}
        className="mx-auto w-full min-w-0 max-w-5xl paper-sheet rounded-xl border border-[var(--border)] bg-white p-4 text-black print:border-none print:p-0 sm:p-10"
      >
        <div className="flex flex-col gap-5 rounded-xl bg-[#141413] px-6 py-5 text-white">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logo.png"
                alt=""
                className="h-10 w-auto rounded bg-white/90 object-contain p-0.5"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = "none";
                }}
              />
              <div>
                <div className="text-xl font-bold">Better Batt Insulation</div>
                <div className="text-xs text-gray-300">Work Order</div>
              </div>
            </div>
            <div className="text-right">
              <div className="text-xs uppercase tracking-wide text-gray-300">Work Order</div>
              <div className="text-2xl font-bold">{workOrder.wo_number}</div>
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          <div className="rounded-lg bg-gray-50 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wide text-gray-500">Job</div>
            <div className="mt-0.5 font-semibold">
              {workOrder.projects ? `${quoteLabel(workOrder.projects)} — ${workOrder.projects.customers?.name || "—"}` : "—"}
            </div>
            <div className="text-gray-600">{siteLine}</div>
            {(workOrder.site_supervisor_name || workOrder.site_supervisor_phone || workOrder.site_supervisor_email) && (
              <div className="mt-1 break-words text-gray-600">
                <span className="text-[10px] uppercase tracking-wide text-gray-500">Site supervisor: </span>
                {[workOrder.site_supervisor_name, workOrder.site_supervisor_phone, workOrder.site_supervisor_email].filter(Boolean).join(" · ")}
              </div>
            )}
          </div>
          <div className="rounded-lg bg-gray-50 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wide text-gray-500">Contractor</div>
            <div className="mt-0.5 font-semibold">{workOrder.subcontractors?.name || "—"}</div>
            <div className="break-words text-gray-600">
              {[workOrder.subcontractors?.phone, workOrder.subcontractors?.email].filter(Boolean).join(" · ") || "—"}
            </div>
          </div>
        </div>

        <div className="mt-5 space-y-2 sm:hidden">
          {computed.map((l, i) => (
            <div key={i} className="rounded-lg border border-gray-200 p-3 text-sm">
              <div className="flex justify-between gap-3 text-xs text-gray-500">
                <span>{fmtDate(l.task_date)}</span>
                <span className="font-semibold text-black">{fmtCurrency(l.cost)}</span>
              </div>
              <div className="mt-1 font-semibold">{l.parts?.name || "—"}</div>
              {l.note && <div className="mt-1 text-gray-700">{l.note}</div>}
              <div className="mt-1 text-xs text-gray-500">
                Qty {l.qty}
                {woLinePacks(l.qty, l.parts) != null ? ` · ${woLinePacks(l.qty, l.parts)} packs` : ""}
              </div>
              {(l.uses ?? []).map((u, j) => (
                <div key={j} className="mt-1 text-xs font-semibold">
                  Uses: {u.name} — {u.qty} {plural(u.unit, u.qty)}
                </div>
              ))}
            </div>
          ))}
          {computed.length === 0 && <div className="py-6 text-center text-gray-400">No task lines.</div>}
        </div>

        <table className="mt-5 hidden w-full text-sm sm:table">
          <thead>
            <tr className="bg-gray-50 text-left text-[10px] uppercase tracking-wide text-gray-500">
              <th className="rounded-l-lg px-2 py-1.5">Date</th>
              <th className="px-2 py-1.5">Product</th>
              <th className="px-2 py-1.5">Notes</th>
              <th className="px-2 py-1.5 text-right">Qty</th>
              <th className="px-2 py-1.5 text-right">Packs</th>
              <th className="rounded-r-lg px-2 py-1.5 text-right">Contractor $</th>
            </tr>
          </thead>
          <tbody>
            {computed.map((l, i) => (
              <tr key={i} className="border-b border-gray-100">
                <td className="px-2 py-2 text-gray-500">{fmtDate(l.task_date)}</td>
                <td className="px-2 py-2 text-gray-600">
                  {l.parts?.name || "—"}
                  {(l.uses ?? []).map((u, j) => (
                    <div key={j} className="mt-0.5 text-xs font-semibold text-black">
                      Uses: {u.name} — {u.qty} {plural(u.unit, u.qty)}
                    </div>
                  ))}
                </td>
                <td className="px-2 py-2">{l.note || "—"}</td>
                <td className="px-2 py-2 text-right">{l.qty}</td>
                <td className="px-2 py-2 text-right">{woLinePacks(l.qty, l.parts) ?? ""}</td>
                <td className="px-2 py-2 text-right font-medium">{fmtCurrency(l.cost)}</td>
              </tr>
            ))}
            {computed.length === 0 && (
              <tr>
                <td colSpan={6} className="py-6 text-center text-gray-400">
                  No task lines.
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {workOrder.notes && <div className="mt-4 rounded-lg bg-gray-50 p-3 text-sm">{workOrder.notes}</div>}

        <div className="mt-5 flex justify-end">
          <div className="w-full rounded-lg bg-gray-50 p-3 text-sm sm:w-64">
            <div className="flex justify-between text-base font-bold">
              <span>Contractor total</span>
              <span>{fmtCurrency(contractorTotal)}</span>
            </div>
          </div>
        </div>

        <div className="mt-6 flex justify-between border-t border-gray-100 pt-3 text-xs text-gray-400">
          <span>Better Batt Insulation</span>
          <span>JSA received: {workOrder.jsa_received ? "Yes" : "No"}</span>
        </div>
      </div>
    </div>
  );
}
