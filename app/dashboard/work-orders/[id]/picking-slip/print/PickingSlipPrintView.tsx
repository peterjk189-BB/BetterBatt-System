"use client";

import Link from "next/link";
import { fmtSplit, packsNeeded } from "@/lib/picking";
import { plural } from "@/lib/units";
import { isPickup, WAREHOUSE_ADDRESS, type StockMethod } from "@/lib/stockMethod";

type Line = {
  id: string;
  qty: number;
  note: string | null;
  part_id: string;
  picked: boolean;
  multi_picked: number | null;
  packs_picked: number | null;
  parts: { name: string; code: string | null; coverage_m2: number; pack_per_multi: number; stock_on_hand?: number | null; pack_unit?: string | null };
};

type WorkOrder = {
  id: string;
  wo_number: string;
  address: string | null;
  customerName: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  quoteNumber: string | null;
  deliveryDate?: string | null;
  invoiceNotes?: { number: string; notes: string }[];
  supplierDelivery?: boolean;
  /** Supply only picking slip (opened from the quote). */
  supplyOrder?: boolean;
  stockMethod?: StockMethod;
  stockTimeSlot?: string | null;
  contractorName?: string | null;
};

export default function PickingSlipPrintView({ workOrder, lines }: { workOrder: WorkOrder; lines: Line[] }) {
  const sup = !!workOrder.supplierDelivery;
  const pickup = !sup && isPickup(workOrder.stockMethod);
  const contractorPickup = pickup && workOrder.stockMethod === "contractor_pickup";
  const collector = contractorPickup ? workOrder.contractorName || "Contractor" : workOrder.customerName || "Customer";
  const today = new Date().toLocaleDateString("en-AU", { day: "2-digit", month: "short", year: "numeric" });

  return (
    <div>
      <div className="mb-6 flex items-center gap-3 print:hidden">
        <Link
          href={`/dashboard/work-orders/${workOrder.id}/picking-slip`}
          className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-accent"
        >
          &larr; Back to picking slip
        </Link>
        <button
          onClick={() => window.print()}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white"
        >
          Print
        </button>
      </div>

      <style jsx global>{`
        @media print {
          @page {
            size: A4 landscape;
            margin: 10mm;
          }
        }
      `}</style>

      <div className="mx-auto max-w-5xl paper-sheet rounded-xl border border-[var(--border)] bg-white p-10 text-black print:border-none print:p-0">
        <div className="flex flex-col gap-5 rounded-xl bg-[#141413] px-6 py-5 text-white">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logo.png"
                alt=""
                className="h-14 w-auto rounded bg-white/90 object-contain p-0.5"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = "none";
                }}
              />
              <div>
                <div className="text-3xl font-bold">Better Batt Insulation</div>
                <div className="text-lg font-semibold tracking-wide text-gray-300">Picking Slip</div>
                {pickup && (
                  <div className="mt-1 inline-block rounded bg-amber-400 px-3 py-0.5 text-xl font-extrabold tracking-widest text-black">
                    {contractorPickup ? "CONTRACTOR PICK-UP" : "CUSTOMER PICK-UP"}
                  </div>
                )}
                {!pickup && !sup && (
                  <div className="mt-1 inline-block rounded bg-white px-3 py-0.5 text-xl font-extrabold tracking-widest text-black">DELIVERY</div>
                )}
              </div>
            </div>
            <div className="text-right">
              <div className="text-sm uppercase tracking-wide text-gray-300">{workOrder.supplyOrder ? "Supply only" : "Work Order"}</div>
              <div className="text-4xl font-bold">{workOrder.wo_number}</div>
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 text-base">
          <div className="rounded-lg bg-gray-50 px-3 py-2">
            <div className="text-xs uppercase tracking-wide text-gray-500">{pickup ? "Job (for reference)" : "Job"}</div>
            <div className="mt-0.5 font-semibold">
              {workOrder.quoteNumber ? `${workOrder.quoteNumber} — ` : ""}
              {workOrder.customerName || "—"}
            </div>
            <div className="text-gray-600">{workOrder.address || "—"}</div>
            {!pickup && (
            <div className="mt-1 text-gray-800">
              <span className="text-gray-500">Contact name:</span> <b>{workOrder.contactName || "—"}</b>
              <span className="ml-4 text-gray-500">Contact phone:</span> <b>{workOrder.contactPhone || "—"}</b>
            </div>
            )}
          </div>
          <div className="rounded-lg bg-gray-50 px-3 py-2">
            <div className="text-xs uppercase tracking-wide text-gray-500">{sup ? "Supplier delivery date" : pickup ? "Pick-up date" : "Delivery date"}</div>
            <div className="mt-0.5 text-lg font-bold">
              {workOrder.deliveryDate
                ? new Date(`${workOrder.deliveryDate}T00:00:00`).toLocaleDateString("en-AU", {
                    weekday: "long",
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                  })
                : "Not set"}
              {!sup && workOrder.stockTimeSlot ? ` · ${workOrder.stockTimeSlot}` : ""}
            </div>
            {pickup && (
              <div className="mt-1 text-gray-800">
                <span className="text-gray-500">Collected by:</span> <b>{collector}</b>
                <div className="text-gray-600">From our warehouse — {WAREHOUSE_ADDRESS}</div>
              </div>
            )}
          </div>
        </div>

        {(workOrder.invoiceNotes ?? []).length > 0 && (
          <div className="mt-4 rounded-lg border-2 border-gray-800 px-3 py-2 text-base">
            <div className="text-xs font-bold uppercase tracking-wide text-gray-500">Tax invoice notes</div>
            {(workOrder.invoiceNotes ?? []).map((n) => (
              <div key={n.number} className="mt-0.5 whitespace-pre-wrap">
                <b>{n.number}:</b> {n.notes}
              </div>
            ))}
          </div>
        )}

        {sup && (
          <div className="mt-4 rounded-lg border-2 border-gray-800 px-3 py-2 text-base font-bold">
            SUPPLIER DELIVERY — ordered from the supplier and delivered to site. Nothing is picked from the shed.
          </div>
        )}
        <table className="mt-5 w-full text-sm">
          <thead>
            <tr className="bg-gray-50 text-left text-[10px] uppercase tracking-wide text-gray-500">
              <th className="rounded-l-lg px-2 py-1.5">Code</th>
              <th className="px-2 py-1.5">Product</th>
              <th className="px-2 py-1.5 text-right">Packs needed</th>
              {sup ? (
                <th className="rounded-r-lg px-2 py-1.5">Received on site (tick / qty)</th>
              ) : (
                <>
                  <th className="px-2 py-1.5 text-right">System stock</th>
                  <th className="px-2 py-1.5">Shelf count</th>
                  <th className="px-2 py-1.5">Short (to order)</th>
                  <th className="rounded-r-lg px-2 py-1.5">Picked</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {(() => {
              // Same product on more than one line: one row, packs added together.
              const rows: { l: Line; needed: number; picked: boolean; mp: number; pp: number }[] = [];
              for (const x of lines) {
                const n = packsNeeded(Number(x.qty) || 0, Number(x.parts.coverage_m2) || 0);
                const hit = rows.find((r) => r.l.part_id === x.part_id);
                if (hit) {
                  hit.needed += n;
                  hit.picked = hit.picked && x.picked;
                  hit.mp += Number(x.multi_picked) || 0;
                  hit.pp += Number(x.packs_picked) || 0;
                } else rows.push({ l: x, needed: n, picked: x.picked, mp: Number(x.multi_picked) || 0, pp: Number(x.packs_picked) || 0 });
              }
              return rows;
            })().map(({ l, needed, picked, mp, pp }) => {
              const packPerMulti = Number(l.parts.pack_per_multi) || 0;
              return (
                <tr key={l.id} className="border-b border-gray-100">
                  <td className="px-2 py-2 text-gray-500">{l.parts.code || "—"}</td>
                  <td className="px-2 py-2 font-medium">
                    {l.parts.name}
                    {packPerMulti > 1 && <span className="ml-1 font-normal text-gray-400">({packPerMulti}/multi)</span>}
                  </td>
                  <td className="px-2 py-2 text-right font-semibold">{needed} {plural(l.parts.pack_unit || "pack", needed)}</td>
                  {sup ? (
                    <td className="whitespace-nowrap px-2 py-2 text-gray-400">☐ &nbsp; Qty: ______</td>
                  ) : (
                    <>
                  <td className="px-2 py-2 text-right text-gray-600">{Number(l.parts.stock_on_hand ?? 0)}</td>
                  <td className="whitespace-nowrap px-2 py-2 text-gray-400">______</td>
                  <td className="whitespace-nowrap px-2 py-2 text-gray-400">______</td>
                  <td className="px-2 py-2">
                    {picked ? (
                      <span className="font-semibold">{fmtSplit(mp, pp)}</span>
                    ) : (
                      <span className="whitespace-nowrap text-gray-400">
                        Multi: ______ &nbsp; Pks: ______
                      </span>
                    )}
                  </td>

                    </>
                  )}
                </tr>
              );
            })}
            {lines.length === 0 && (
              <tr>
                <td colSpan={sup ? 4 : 7} className="py-6 text-center text-gray-400">
                  No material lines on this work order.
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {pickup && (
          <div className="mt-6 rounded-lg border-2 border-gray-800 px-3 py-3 text-sm">
            <div className="text-xs font-bold uppercase tracking-wide text-gray-500">Collection — sign when the stock is taken</div>
            <div className="mt-3 grid grid-cols-3 gap-6">
              <div>Name: ____________________________</div>
              <div>Signature: ________________________</div>
              <div>Date / time: ______________________</div>
            </div>
            <div className="mt-2 text-xs text-gray-600">
              I have checked the stock above and received it in full. Once signed for, the goods are the {contractorPickup ? "contractor's" : "customer's"} responsibility.
            </div>
          </div>
        )}
        <div className="mt-6 flex justify-between border-t border-gray-100 pt-3 text-xs text-gray-400">
          <span>Better Batt Insulation · printed {today}</span>
          <span>Picked by: _______________________</span>
        </div>
      </div>
    </div>
  );
}
