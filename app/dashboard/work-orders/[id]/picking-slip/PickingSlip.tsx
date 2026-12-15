"use client";

import { plural, unitsOf } from "@/lib/units";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { logAudit } from "@/lib/audit";
import { fmtPacks, fmtSplit, lineStatus, packsNeeded, STATUS_LABELS, STATUS_STYLES } from "@/lib/picking";
import { isPickup, STOCK_METHOD_LABELS, WAREHOUSE_ADDRESS, type StockMethod } from "@/lib/stockMethod";

type Part = {
  id: string;
  name: string;
  code: string | null;
  coverage_m2: number;
  pack_cost_ex_gst: number;
  supplier_id: string | null;
  stock_on_hand: number;
  multi?: number | null;
  pks?: number | null;
  pack_per_multi: number;
  pack_unit?: string | null;
  multi_unit?: string | null;
};

type Line = {
  id: string;
  qty: number;
  note: string | null;
  part_id: string;
  allocated: boolean;
  allocated_at: string | null;
  picked: boolean;
  picked_at: string | null;
  pick_note?: string | null;
  multi_picked: number | null;
  packs_picked: number | null;
  multi_returned: number;
  packs_returned: number;
  returned_at: string | null;
  leftover_multi?: number;
  leftover_packs?: number;
  leftover_at?: string | null;
  parts: Part;
};

function fmtDateTime(d: string | null) {
  if (!d) return "";
  return new Date(d).toLocaleString("en-AU", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

export default function PickingSlip({
  workOrder,
  lines,
  reservedByPart,
  onDraft = {},
  extraCost = 0,
}: {
  workOrder: { id: string; wo_number: string; address: string | null; customerName: string | null; contactName?: string | null; contactPhone?: string | null; quoteNumber: string | null; deliveryDate?: string | null; invoiceNotes?: { number: string; notes: string }[]; supplierDelivery?: boolean; materialsDeliveredAt?: string | null; supplyQuoteId?: string | null; stockMethod?: StockMethod; stockTimeSlot?: string | null; stockMethodAvailable?: boolean; contractorName?: string | null };
  lines: Line[];
  reservedByPart: Record<string, number>;
  /** Shortfalls already on a draft purchase order for this job, by part. */
  onDraft?: Record<string, { poId: string; poNumber: string; qty: number }>;
  /** Extra stock used on this job (migration 0129), ex GST. Adds to the real cost. */
  extraCost?: number;
}) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pickMulti, setPickMulti] = useState<Record<string, string>>({});
  const [pickPks, setPickPks] = useState<Record<string, string>>({});
  const [drafts, setDrafts] = useState(onDraft);
  const [orderMsg, setOrderMsg] = useState<{ poId: string; text: string } | null>(null);
  const [retMulti, setRetMulti] = useState<Record<string, string>>({});
  const [retPks, setRetPks] = useState<Record<string, string>>({});
  const [loMulti, setLoMulti] = useState<Record<string, string>>({});
  const [loPks, setLoPks] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [deliveryDate, setDeliveryDate] = useState(workOrder.deliveryDate || "");
  const [dateStatus, setDateStatus] = useState<"" | "saving" | "saved">("");
  const [supplierMode, setSupplierMode] = useState(!!workOrder.supplierDelivery);
  const [deliveredAt, setDeliveredAt] = useState<string | null>(workOrder.materialsDeliveredAt ?? null);
  const [savingDelivered, setSavingDelivered] = useState(false);
  const [stockMethod, setStockMethod] = useState<StockMethod>(workOrder.stockMethod ?? "delivery");
  const [timeSlot, setTimeSlot] = useState(workOrder.stockTimeSlot ?? "");
  const pickup = !supplierMode && isPickup(stockMethod);

  // Delivery / contractor pick-up / customer pick-up (migration 0120). Pick-ups show amber on the Calendar.
  async function saveStockMethod(next: StockMethod, slot: string = timeSlot) {
    setError(null);
    const { error: err } = await supabase
      .from("work_orders")
      .update({ stock_method: next, stock_time_slot: slot || null })
      .eq("id", workOrder.id);
    if (err) {
      setError(err.message?.includes("stock_method") || err.message?.includes("stock_time_slot") ? "Couldn't save — run migration 0120 in Supabase first." : err.message);
      return;
    }
    const changed = next !== stockMethod;
    setStockMethod(next);
    setTimeSlot(slot);
    logAudit(supabase, {
      eventType: "update",
      entityType: "work order",
      entityId: workOrder.id,
      entityLabel: `WO${workOrder.wo_number}`,
      details: changed ? `Stock: ${STOCK_METHOD_LABELS[next]}` : slot ? `Stock time ${slot}` : "Stock time cleared",
    });
  }

  // Tick once the stock has been delivered to site. The Calendar chip keeps its colour and shows "✓ Delivered".
  async function setDelivered(done: boolean) {
    setSavingDelivered(true);
    setError(null);
    const when = done ? new Date().toISOString() : null;
    const { error: err } = await supabase.from("work_orders").update({ materials_delivered_at: when }).eq("id", workOrder.id);
    setSavingDelivered(false);
    if (err) {
      setError(err.message?.includes("materials_delivered_at") ? "Couldn't save — run migration 0073 in Supabase first." : err.message);
      return;
    }
    setDeliveredAt(when);
    const what = pickup ? "picked up" : "delivered";
    logAudit(supabase, {
      eventType: "update",
      entityType: "work order",
      entityId: workOrder.id,
      entityLabel: `WO${workOrder.wo_number}`,
      details: done ? `Stock marked ${what}` : `${pickup ? "Picked up" : "Delivered"} tick removed`,
    });
  }
  // The same product can be on the work order more than once (e.g. external and internal walls). Orders and
  // shortfalls are worked out per product (all its lines added together), and shown once on the first line.
  const partAll: Record<string, number> = {};
  const partOpen: Record<string, number> = {};
  const firstAll: Record<string, string> = {};
  const firstOpen: Record<string, string> = {};
  for (const l of lines) {
    const n = packsNeeded(Number(l.qty) || 0, Number(l.parts.coverage_m2) || 0);
    partAll[l.part_id] = (partAll[l.part_id] || 0) + n;
    if (!firstAll[l.part_id]) firstAll[l.part_id] = l.id;
    if (!l.picked) {
      partOpen[l.part_id] = (partOpen[l.part_id] || 0) + n;
      if (!firstOpen[l.part_id]) firstOpen[l.part_id] = l.id;
    }
  }
  const [orderingAll, setOrderingAll] = useState(false);
  // Supplier delivery orders the full quantity needed; warehouse stock is not considered.
  const supplierQty = (l: Line) => partAll[l.part_id] || 0;

  // The same product on more than one line (and all in the same state) is shown as ONE row with the packs added together.
  // The first line carries the real pick; the others are marked picked/allocated with nothing extra so stock is only taken once.
  const sibsOf: Record<string, Line[]> = {};
  const hiddenIds = new Set<string>();
  if (!supplierMode) {
    const byPart: Record<string, Line[]> = {};
    for (const l of lines) (byPart[l.part_id] ||= []).push(l);
    for (const grp of Object.values(byPart)) {
      if (grp.length < 2) continue;
      const st = lineStatus(grp[0]);
      if (!grp.every((x) => lineStatus(x) === st)) continue;
      sibsOf[grp[0].id] = grp.slice(1);
      grp.slice(1).forEach((x) => hiddenIds.add(x.id));
    }
  }

  async function setSupplierDelivery(on: boolean) {
    setError(null);
    const { error: err } = await supabase.from("work_orders").update({ supplier_delivery: on }).eq("id", workOrder.id);
    // Supplier delivery always goes to site, so a pick-up choice is switched back to Delivery.
    if (!err && on && isPickup(stockMethod)) await saveStockMethod("delivery");
    if (err) {
      setError(err.message?.includes("supplier_delivery") ? "Couldn't save — run migration 0071 in Supabase first." : err.message);
      return;
    }
    setSupplierMode(on);
    logAudit(supabase, {
      eventType: "update",
      entityType: "work order",
      entityId: workOrder.id,
      entityLabel: `WO${workOrder.wo_number}`,
      details: on ? "Marked as supplier delivery (not picked from stock)" : "Supplier delivery switched off",
    });
  }

  /** Supplier delivery: add every product line (full packs needed) to the supplier's draft purchase order. */
  async function orderAllFromSupplier() {
    setOrderingAll(true);
    setError(null);
    setOrderMsg(null);
    let n = 0;
    for (const l of lines) {
      if (firstAll[l.part_id] !== l.id) continue; // one order line per product
      const needed = supplierQty(l);
      if (needed > 0 && drafts[l.part_id]?.qty !== needed) {
        await orderShortfall(l, needed);
        n++;
      }
    }
    setOrderingAll(false);
    if (n === 0) setOrderMsg({ poId: "", text: "Everything on this job is already on a draft purchase order." });
  }

  async function saveDeliveryDate(value: string) {
    setDeliveryDate(value);
    setDateStatus("saving");
    setError(null);
    const { error: err } = await supabase
      .from("work_orders")
      .update({ stock_delivery_date: value || null })
      .eq("id", workOrder.id);
    if (err) {
      setDateStatus("");
      setError(err.message?.includes("stock_delivery_date") ? "Couldn't save the delivery date — run migration 0028 in Supabase first." : err.message);
      return;
    }
    setDateStatus("saved");
    logAudit(supabase, {
      eventType: "update",
      entityType: "work order",
      entityId: workOrder.id,
      entityLabel: `WO${workOrder.wo_number}`,
      details: value ? `Stock ${pickup ? "pick-up" : "delivery"} date ${value}` : `Stock ${pickup ? "pick-up" : "delivery"} date cleared`,
    });
  }

  async function run(lineId: string, label: string, action: () => Promise<{ error: any }>) {
    setBusyId(lineId);
    setError(null);
    const { error: err } = await action();
    setBusyId(null);
    if (err) {
      setError(err.message || `Failed to ${label}`);
      return;
    }
    await logAudit(supabase, {
      eventType: "update",
      entityType: "work order line",
      entityId: lineId,
      entityLabel: `WO${workOrder.wo_number}`,
      details: label,
    });
    router.refresh();
  }

  const allocate = (l: Line) =>
    run(l.id, "Allocated from stock", async () => {
      for (const x of [l, ...(sibsOf[l.id] ?? [])]) {
        const r = await supabase.rpc("allocate_wo_line", { p_line_id: x.id });
        if (r.error) return r;
      }
      return { error: null };
    });
  const deallocate = (l: Line) =>
    run(l.id, "Released allocation", async () => {
      for (const x of [l, ...(sibsOf[l.id] ?? [])]) {
        const r = await supabase.rpc("deallocate_wo_line", { p_line_id: x.id });
        if (r.error) return r;
      }
      return { error: null };
    });
  // The pick note lives in its own column (migration 0096); if it isn't there yet the update just fails quietly.
  const setPickNote = async (lineId: string, note: string | null) => {
    await supabase.from("work_order_lines").update({ pick_note: note }).eq("id", lineId);
  };
  const unpick = (l: Line) =>
    run(l.id, "Undid pick", async () => {
      for (const x of [l, ...(sibsOf[l.id] ?? [])]) {
        const r = await supabase.rpc("unpick_wo_line", { p_line_id: x.id });
        if (r.error) return r;
        if (x.pick_note) await setPickNote(x.id, null);
      }
      return { error: null };
    });
  /** One click: add this shortfall to the open draft PO for the supplier (or start one), without leaving the slip. */
  async function orderShortfall(l: Line, shortfall: number) {
    setBusyId(l.id);
    setError(null);
    setOrderMsg(null);
    try {
      const supplierId = l.parts.supplier_id || null;
      const cost = Number(l.parts.pack_cost_ex_gst) || 0;
      // Supplier-delivery jobs don't carry a "Shortfall for WO…" note onto the PO (the line is already tied to the job).
      const jobNote = supplierMode ? "" : `Shortfall for WO${workOrder.wo_number}${workOrder.customerName ? " — " + workOrder.customerName : ""}`;

      // The draft this job already has for this part, otherwise the newest open draft for the supplier.
      let poId = drafts[l.part_id]?.poId ?? null;
      let poNumber = drafts[l.part_id]?.poNumber ?? "";
      if (!poId) {
        let q = supabase.from("purchase_orders").select("id, po_number, notes, delivery_address").eq("status", "Draft").eq("archived", false);
        q = supplierId ? q.eq("supplier_id", supplierId) : q.is("supplier_id", null);
        const { data: found } = await q.order("created_at", { ascending: false }).limit(10);
        // Only reuse a draft that has no address yet or is already going to this site; a draft for another
        // address would send this job's materials to the wrong place, so start a new one instead.
        const siteAddr = (workOrder.address || "").trim().toLowerCase();
        const existing = ((found ?? []) as any[]).find((d) => !(d.delivery_address || "").trim() || (d.delivery_address || "").trim().toLowerCase() === siteAddr);
        if (existing) {
          poId = existing.id;
          poNumber = existing.po_number || "PO";
          if (!(existing.delivery_address || "").trim() && workOrder.address) {
            await supabase.from("purchase_orders").update({ delivery_address: workOrder.address }).eq("id", existing.id);
          }
          if (jobNote && !(existing.notes || "").includes(`WO${workOrder.wo_number}`)) {
            await supabase
              .from("purchase_orders")
              .update({ notes: [existing.notes, jobNote].filter(Boolean).join("\n") })
              .eq("id", existing.id);
          }
        } else {
          const poRow = { supplier_id: supplierId, status: "Draft", delivery_address: workOrder.address || null, notes: jobNote || null };
          // From a job: delivered straight to site, so no stock receipt (flag needs migration 0073).
          let ins = await supabase.from("purchase_orders").insert({ ...poRow, site_delivery: true }).select("id, po_number").single();
          if (ins.error && /site_delivery/.test(ins.error.message)) ins = await supabase.from("purchase_orders").insert(poRow).select("id, po_number").single();
          const { data: created, error: createErr } = ins;
          if (createErr || !created) throw new Error(createErr?.message || "Couldn't create the purchase order.");
          poId = created.id;
          poNumber = created.po_number || "PO";
          logAudit(supabase, {
            eventType: "create",
            entityType: "purchase_order",
            entityId: created.id,
            entityLabel: poNumber,
            details: `Drafted from picking slip WO${workOrder.wo_number}`,
          });
        }
      }

      // Same part + same job already on this PO: update the quantity instead of adding a second line.
      const { data: sameLine } = await supabase
        .from("purchase_order_lines")
        .select("id")
        .eq("purchase_order_id", poId)
        .eq("part_id", l.part_id)
        .eq("work_order_id", workOrder.id)
        .limit(1);
      if (sameLine && sameLine.length > 0) {
        const { error: updErr } = await supabase
          .from("purchase_order_lines")
          .update({ qty_pks: shortfall })
          .eq("id", sameLine[0].id);
        if (updErr) throw new Error(updErr.message);
      } else {
        const { error: insErr } = await supabase.from("purchase_order_lines").insert({
          purchase_order_id: poId,
          part_id: l.part_id,
          work_order_id: workOrder.id,
          qty_multi: 0,
          qty_pks: shortfall,
          received_multi: 0,
          received_pks: 0,
          unit_cost: cost,
        });
        if (insErr) {
          throw new Error(
            insErr.message.includes("work_order_id") ? "Couldn't save the line — run migration 0029 in Supabase first." : insErr.message
          );
        }
      }
      setDrafts((d) => ({ ...d, [l.part_id]: { poId: poId!, poNumber, qty: shortfall } }));
      setOrderMsg({ poId: poId!, text: `Added ${fmtPacks(shortfall)} of ${l.parts.name} to draft ${poNumber}.` });
    } catch (e: any) {
      setError(e?.message || "Couldn't add to a purchase order.");
    } finally {
      setBusyId(null);
    }
  }

  const returnStock = (l: Line) => {
    const multi = Math.round(Number(retMulti[l.id] || 0)) || 0;
    const pks = Math.round(Number(retPks[l.id] || 0)) || 0;
    if (multi <= 0 && pks <= 0) {
      setError("Enter how many multis and/or packs came back.");
      return;
    }
    return run(l.id, `Returned ${fmtSplit(multi, pks)} to stock`, async () => {
      const r = await supabase.rpc("return_wo_line", { p_line_id: l.id, p_multi: multi, p_pks: pks });
      if (!r.error) {
        setRetMulti((prev) => ({ ...prev, [l.id]: "" }));
        setRetPks((prev) => ({ ...prev, [l.id]: "" }));
      }
      return r;
    });
  };
  // Supplier-delivered jobs: packs left over on site that the office takes back onto the shelf.
  const recordLeftover = (l: Line, clear = false) => {
    const multi = clear ? 0 : Math.round(Number(loMulti[l.id] || 0)) || 0;
    const pks = clear ? 0 : Math.round(Number(loPks[l.id] || 0)) || 0;
    if (!clear && multi <= 0 && pks <= 0) {
      setError("Enter how many multis and/or packs came back from site.");
      return;
    }
    return run(l.id, clear ? "Cleared leftover" : `Leftover ${fmtSplit(multi, pks)} back in stock`, async () => {
      const r = await supabase.rpc("leftover_wo_line", { p_line_id: l.id, p_multi: multi, p_pks: pks });
      if (r.error && /leftover_wo_line|schema cache/i.test(r.error.message)) {
        return { ...r, error: { ...r.error, message: "Run migration 0085 in Supabase first." } } as any;
      }
      if (!r.error) {
        setLoMulti((prev) => ({ ...prev, [l.id]: "" }));
        setLoPks((prev) => ({ ...prev, [l.id]: "" }));
      }
      return r;
    });
  };
  const unreturn = (l: Line) =>
    run(l.id, "Undid return", async () => await supabase.rpc("unreturn_wo_line", { p_line_id: l.id }));
  // One pick for the whole row: the first line takes the stock, any combined lines are just marked picked.
  const pickGroup = (l: Line, multi: number, pks: number) =>
    run(l.id, `Picked ${fmtSplit(multi, pks)}`, async () => {
      const r = await supabase.rpc("pick_wo_line", { p_line_id: l.id, p_multi: multi, p_pks: pks });
      if (r.error) return r;
      if (l.pick_note) await setPickNote(l.id, null);
      for (const x of sibsOf[l.id] ?? []) {
        const rs = await supabase.rpc("pick_wo_line", { p_line_id: x.id, p_multi: 0, p_pks: 0 });
        if (rs.error) return rs;
      }
      return { error: null };
    });
  const pick = (l: Line) => {
    const multi = Math.round(Number(pickMulti[l.id] || 0)) || 0;
    const pks = Math.round(Number(pickPks[l.id] || 0)) || 0;
    if (multi <= 0 && pks <= 0) {
      setError("Enter how many multis and/or packs you're picking.");
      return;
    }
    return pickGroup(l, multi, pks);
  };

  const money = (n: number) => n.toLocaleString("en-AU", { style: "currency", currency: "AUD" });
  const costRows = lines.map((l) => {
    const ppm = Number(l.parts.pack_per_multi) || 0;
    const cost = Number(l.parts.pack_cost_ex_gst) || 0;
    const pickedPacks = (Number(l.multi_picked) || 0) * ppm + (Number(l.packs_picked) || 0);
    const returnedPacks = (Number(l.multi_returned) || 0) * ppm + (Number(l.packs_returned) || 0);
    return {
      picked: l.picked,
      quoted: packsNeeded(Number(l.qty) || 0, Number(l.parts.coverage_m2) || 0) * cost,
      pickedCost: l.picked ? pickedPacks * cost : 0,
      returnedCost: l.picked ? returnedPacks * cost : 0,
    };
  });
  const quotedCost = costRows.reduce((s, r) => s + r.quoted, 0);
  const pickedCost = costRows.reduce((s, r) => s + r.pickedCost, 0);
  const returnedCost = costRows.reduce((s, r) => s + r.returnedCost, 0);

  return (
    <div>
      <div className="flex items-center justify-between">
        {workOrder.supplyQuoteId ? (
          <Link href={`/dashboard/quotes/${workOrder.supplyQuoteId}`} className="text-sm text-[var(--muted)] hover:underline">
            &larr; Quote {workOrder.quoteNumber}
          </Link>
        ) : (
          <Link href={`/dashboard/work-orders/${workOrder.id}`} className="text-sm text-[var(--muted)] hover:underline">
            &larr; Work order WO{workOrder.wo_number}
          </Link>
        )}
        <Link
          href={`/dashboard/work-orders/${workOrder.id}/picking-slip/print`}
          className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:border-accent"
        >
          Print picking slip
        </Link>
      </div>
      <h1 className="mt-1 text-2xl font-bold">
        {workOrder.supplyQuoteId ? `Picking slip — Supply only ${workOrder.wo_number}` : `Picking slip — WO${workOrder.wo_number}`}
      </h1>
      {workOrder.supplyQuoteId && (
        <p className="mt-1 text-xs text-[var(--muted)]">
          Products come from the supply only quote. Change the quote and open the picking slip from it again to update anything not yet allocated or picked.
        </p>
      )}
      <p className="mt-1 text-sm text-[var(--muted)]">
        {[workOrder.customerName, workOrder.address].filter(Boolean).join(" — ") || "No address on file"}
        {workOrder.quoteNumber ? ` · ${workOrder.quoteNumber}` : ""}
      </p>
      <p className="mt-1 text-sm">
        <span className="text-[var(--muted)]">Contact name:</span> <b>{workOrder.contactName || "—"}</b>
        <span className="ml-4 text-[var(--muted)]">Contact phone:</span> <b>{workOrder.contactPhone || "—"}</b>
      </p>

      {(workOrder.invoiceNotes ?? []).length > 0 && (
        <div className="mt-3 rounded-xl border px-4 py-3 text-sm" style={{ background: "#3a3112", borderColor: "#5b4b14", color: "#fde68a" }}>
          <div className="text-xs font-bold uppercase tracking-wide">Tax invoice notes</div>
          {(workOrder.invoiceNotes ?? []).map((n) => (
            <div key={n.number} className="mt-1 whitespace-pre-wrap">
              <b>{n.number}:</b> {n.notes}
            </div>
          ))}
        </div>
      )}

      {!supplierMode && (
        <div className="mt-4 flex flex-wrap items-center gap-3 text-sm font-medium">
          How the stock goes out
          <div className="inline-flex overflow-hidden rounded-lg border border-[var(--border)] font-normal">
            {(["delivery", "contractor_pickup", "customer_pickup"] as StockMethod[]).map((m) => (
              <button
                key={m}
                type="button"
                disabled={workOrder.stockMethodAvailable === false}
                onClick={() => m !== stockMethod && saveStockMethod(m)}
                className={`px-4 py-1.5 ${stockMethod === m ? (isPickup(m) ? "bg-amber-500 font-semibold text-white" : "bg-accent font-semibold text-white") : "hover:bg-black/5"} disabled:opacity-60`}
              >
                {STOCK_METHOD_LABELS[m]}
              </button>
            ))}
          </div>
          {workOrder.stockMethodAvailable === false && (
            <span className="text-xs font-normal text-[var(--muted)]">Run migration 0120 in Supabase to turn on pick-ups.</span>
          )}
        </div>
      )}
      {pickup && (
        <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          <b>{stockMethod === "contractor_pickup" ? "Contractor pick-up" : "Customer pick-up"}</b> — collected from our warehouse at {WAREHOUSE_ADDRESS}
          {stockMethod === "contractor_pickup" && (
            <>
              {" "}by <b>{workOrder.contractorName || "the contractor (none allocated yet)"}</b>
            </>
          )}
          {stockMethod === "customer_pickup" && workOrder.customerName && (
            <>
              {" "}by <b>{workOrder.customerName}</b>
            </>
          )}
          . Shows amber on the Calendar.
        </div>
      )}

      <label className="mt-4 flex flex-wrap items-center gap-3 text-sm font-medium">
        {pickup ? "Pick-up date" : "Delivery date"}
        <input
          type="date"
          value={deliveryDate}
          onChange={(e) => saveDeliveryDate(e.target.value)}
          className="rounded-lg border border-[var(--border)] px-3 py-1.5 font-normal"
        />
        {!supplierMode && workOrder.stockMethodAvailable !== false && (
          <select
            value={timeSlot}
            onChange={(e) => saveStockMethod(stockMethod, e.target.value)}
            className="rounded-lg border border-[var(--border)] px-3 py-1.5 font-normal"
            aria-label="Time of day"
          >
            <option value="">Any time</option>
            <option value="AM">AM</option>
            <option value="PM">PM</option>
          </select>
        )}
        <span className="text-xs font-normal text-[var(--muted)]">
          {dateStatus === "saving" ? "Saving..." : dateStatus === "saved" ? "Saved — shows on the printed picking slip and the Calendar" : "Shows on the printed picking slip and the Calendar"}
        </span>
      </label>

      <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" checked={supplierMode} onChange={(e) => setSupplierDelivery(e.target.checked)} />
          Supplier delivery — order everything from the supplier (nothing picked from stock)
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" checked={!!deliveredAt} disabled={savingDelivered} onChange={(e) => setDelivered(e.target.checked)} />
          {pickup ? "Picked up" : "Delivered"}
        </label>
        {deliveredAt && (
          <span className="rounded-full bg-green-100 px-3 py-1 text-xs font-semibold text-green-800">
            ✓ {pickup ? "Picked up" : "Delivered"} {new Date(deliveredAt).toLocaleDateString("en-AU")}
          </span>
        )}
        {supplierMode && (
          <button
            onClick={orderAllFromSupplier}
            disabled={orderingAll || lines.length === 0}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
          >
            {orderingAll ? "Adding…" : "Order all lines from supplier"}
          </button>
        )}
      </div>

      {orderMsg && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-green-300 bg-green-50 px-4 py-2 text-sm text-green-900">
          <span>{orderMsg.text}</span>
          {orderMsg.poId && (
            <Link href={`/dashboard/purchase-orders/${orderMsg.poId}`} className="font-medium underline">
              Open the draft PO
            </Link>
          )}
        </div>
      )}
      {error && <div className="mt-4 rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-900">{error}</div>}

      {lines.length === 0 && (
        <div className="mt-6 rounded-xl border border-dashed border-[var(--border)] px-4 py-10 text-center text-sm text-[var(--muted)]">
          This work order has no material (product) lines to pick — only labour lines.
        </div>
      )}

      {!supplierMode && costRows.some((r) => r.picked) && (
        <div className="mt-6 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <h2 className="text-sm font-bold uppercase tracking-wide text-[var(--muted)]">Real material cost (ex GST)</h2>
          <div className="mt-2 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div>
              <div className="text-xs text-[var(--muted)]">Quoted</div>
              <div className="text-lg font-semibold tabular-nums">{money(quotedCost)}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--muted)]">Picked</div>
              <div className="text-lg font-semibold tabular-nums">{money(pickedCost)}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--muted)]">Returned to stock</div>
              <div className="text-lg font-semibold tabular-nums">− {money(returnedCost)}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--muted)]">Real cost of the job</div>
              {extraCost > 0 && <div className="text-xs text-[var(--muted)]">incl. {money(extraCost)} extra stock used</div>}
              <div className="text-lg font-semibold tabular-nums text-accent">{money(pickedCost - returnedCost + extraCost)}</div>
            </div>
          </div>
          <p className="mt-2 text-xs text-[var(--muted)]">
            Real cost = packs picked minus packs returned, at each item&apos;s pack cost. Enter what came back in the “Back” boxes
            against each picked line.
          </p>
        </div>
      )}

      {supplierMode && lines.length > 0 && (() => {
        const rows = lines.map((l) => {
          const ppm = Number(l.parts.pack_per_multi) || 0;
          const cost = Number(l.parts.pack_cost_ex_gst) || 0;
          return {
            ordered: packsNeeded(Number(l.qty) || 0, Number(l.parts.coverage_m2) || 0) * cost,
            left: ((Number(l.leftover_multi) || 0) * ppm + (Number(l.leftover_packs) || 0)) * cost,
          };
        });
        const ordered = rows.reduce((t, r) => t + r.ordered, 0);
        const left = rows.reduce((t, r) => t + r.left, 0);
        return (
          <div className="mt-6 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <h2 className="text-sm font-bold uppercase tracking-wide text-[var(--muted)]">Real material cost (ex GST)</h2>
            <div className={`mt-2 grid gap-4 ${extraCost > 0 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"}`}>
              <div>
                <div className="text-xs text-[var(--muted)]">Ordered from supplier</div>
                <div className="text-lg font-semibold tabular-nums">{money(ordered)}</div>
              </div>
              <div>
                <div className="text-xs text-[var(--muted)]">Leftover back in stock</div>
                <div className="text-lg font-semibold tabular-nums">− {money(left)}</div>
              </div>
              {extraCost > 0 && (
                <div>
                  <div className="text-xs text-[var(--muted)]">Extra stock used</div>
                  <div className="text-lg font-semibold tabular-nums">+ {money(extraCost)}</div>
                </div>
              )}
              <div>
                <div className="text-xs text-[var(--muted)]">Real cost of the job</div>
                <div className="text-lg font-semibold tabular-nums text-accent">{money(ordered - left + extraCost)}</div>
              </div>
            </div>
            <p className="mt-2 text-xs text-[var(--muted)]">
              When the contractor reports packs left on site, enter what came back in the “Leftover back” boxes against each line. They go onto the shelf
              and come off this job&apos;s cost in the Profit &amp; Loss report.
            </p>
          </div>
        );
      })()}

      <div className="mt-6 overflow-x-auto rounded-xl border border-[var(--border)]">
        <table className="w-full text-sm">
          <thead className="bg-[#f2f0ec] text-left text-xs uppercase text-[var(--muted)]">
            <tr>
              <th className="px-3 py-2">Product</th>
              <th className="px-3 py-2 text-right">Needed (m² / LM)</th>
              <th className="px-3 py-2 text-right">Packs needed</th>
              {supplierMode ? (
                <>
                  <th className="px-3 py-2">Supply</th>
                  <th className="px-3 py-2">Leftover back from site</th>
                </>
              ) : (
                <>
                  <th className="px-3 py-2 text-right">On hand</th>
                  <th className="px-3 py-2 text-right">Reserved elsewhere</th>
                  <th className="px-3 py-2 text-right">Available</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2"></th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {lines.filter((x) => !hiddenIds.has(x.id)).map((l) => {
              const grp = [l, ...(sibsOf[l.id] ?? [])];
              const qty = grp.reduce((t, x) => t + (Number(x.qty) || 0), 0);
              const stockOnHand = Number(l.parts.stock_on_hand) || 0;
              const needed = grp.reduce((t, x) => t + packsNeeded(Number(x.qty) || 0, Number(x.parts.coverage_m2) || 0), 0);
              const sumOf = (k: "multi_picked" | "packs_picked" | "multi_returned" | "packs_returned") => grp.reduce((t, x) => t + (Number((x as any)[k]) || 0), 0);
              const reserved = reservedByPart[l.part_id] || 0;
              const available = stockOnHand - reserved;
              const shortfall = Math.max(0, Math.ceil((partOpen[l.part_id] || 0) - available - 1e-9));
              const showOrder = firstOpen[l.part_id] === l.id;
              const dupCount = lines.filter((x) => x.part_id === l.part_id).length;
              const status = lineStatus(l);
              const busy = busyId === l.id;

              return (
                <tr key={l.id} className="border-t border-[var(--border)] align-top">
                  <td className="px-3 py-2">
                    <div className="font-medium">{l.parts.name}</div>
                    {grp.length > 1 && <div className="text-xs text-[var(--muted)]">{grp.length} lines combined</div>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{qty}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{needed ? `${needed} ${plural(l.parts.pack_unit || "pack", needed)}` : "—"}</td>
                  {supplierMode ? (
                    <>
                    <td className="px-3 py-2">
                      <span className="rounded-full border border-[var(--border)] px-2.5 py-0.5 text-xs font-medium">Order from supplier</span>
                      {drafts[l.part_id] && firstAll[l.part_id] !== l.id ? (
                        <div className="mt-1 text-xs text-[var(--muted)]">Ordered together with the first {l.parts.name} line</div>
                      ) : drafts[l.part_id] ? (
                        <div className="mt-1 text-xs">
                          <Link href={`/dashboard/purchase-orders/${drafts[l.part_id].poId}`} className="text-accent hover:underline">
                            On draft {drafts[l.part_id].poNumber} · {fmtPacks(drafts[l.part_id].qty)}
                          </Link>
                          {drafts[l.part_id].qty !== supplierQty(l) && supplierQty(l) > 0 && (
                            <button
                              onClick={() => orderShortfall(l, supplierQty(l))}
                              disabled={busy}
                              className="mt-1 block font-medium text-red-700 hover:underline disabled:opacity-60"
                            >
                              Update draft to {fmtPacks(supplierQty(l))}
                            </button>
                          )}
                        </div>
                      ) : firstAll[l.part_id] !== l.id ? (
                        <div className="mt-1 text-xs text-[var(--muted)]">Ordered together with the first {l.parts.name} line</div>
                      ) : supplierQty(l) === 0 ? (
                        <div className="mt-1 text-xs text-[var(--muted)]">Covered by warehouse stock — nothing to order</div>
                      ) : (
                        <button
                          onClick={() => orderShortfall(l, supplierQty(l))}
                          disabled={busy}
                          className="mt-1 block text-xs font-medium text-accent hover:underline disabled:opacity-60"
                        >
                          Add to purchase order ({fmtPacks(supplierQty(l))}{dupCount > 1 ? `, ${dupCount} lines combined` : ""})
                        </button>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-end gap-1.5">
                        {unitsOf(l.parts).hasBulk && (
                          <label className="flex flex-col items-end text-[10px] capitalize text-[var(--muted)]">
                            {unitsOf(l.parts).bulk}
                            <input
                              type="number"
                              step="1"
                              min="0"
                              placeholder="0"
                              value={loMulti[l.id] ?? ""}
                              onChange={(e) => setLoMulti((prev) => ({ ...prev, [l.id]: e.target.value }))}
                              className="w-14 rounded-lg border border-[var(--border)] px-2 py-1.5 text-right text-xs"
                            />
                          </label>
                        )}
                        <label className="flex flex-col items-end text-[10px] capitalize text-[var(--muted)]">
                          {plural(unitsOf(l.parts).one, 2)}
                          <input
                            type="number"
                            step="1"
                            min="0"
                            placeholder="0"
                            value={loPks[l.id] ?? ""}
                            onChange={(e) => setLoPks((prev) => ({ ...prev, [l.id]: e.target.value }))}
                            className="w-14 rounded-lg border border-[var(--border)] px-2 py-1.5 text-right text-xs"
                          />
                        </label>
                        <button
                          onClick={() => recordLeftover(l)}
                          disabled={busy}
                          className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:border-accent disabled:opacity-60"
                        >
                          Back in stock
                        </button>
                      </div>
                      {(Number(l.leftover_multi) > 0 || Number(l.leftover_packs) > 0) && (
                        <div className="mt-1 text-xs text-[#1f6b35]">
                          Back: {fmtSplit(Number(l.leftover_multi) || 0, Number(l.leftover_packs) || 0)}
                          {l.leftover_at ? ` · ${fmtDateTime(l.leftover_at)}` : ""}{" "}
                          <button onClick={() => recordLeftover(l, true)} disabled={busy} className="text-[var(--muted)] hover:underline">
                            Undo
                          </button>
                        </div>
                      )}
                    </td>
                    </>
                  ) : (
                    <>
                  <td className="px-3 py-2 text-right tabular-nums">{stockOnHand}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-[var(--muted)]">{reserved || "—"}</td>
                  <td className={`px-3 py-2 text-right tabular-nums font-medium ${available < needed ? "text-red-700" : ""}`}>
                    {Math.round(available * 100) / 100}
                  </td>
                  <td className="px-3 py-2">
                    <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${STATUS_STYLES[status]}`}>
                      {STATUS_LABELS[status]}
                    </span>
                    {status === "picked" && l.picked_at && (
                      <div className="mt-1 text-xs text-[var(--muted)]">
                        {fmtSplit(sumOf("multi_picked"), sumOf("packs_picked"))} · {fmtDateTime(l.picked_at)}
                      </div>
                    )}
                    {status === "picked" && l.pick_note && <div className="mt-1 text-xs text-[var(--muted)]">{l.pick_note}</div>}
                    {status === "picked" && (l.multi_returned > 0 || l.packs_returned > 0) && (
                      <div className="mt-1 text-xs text-[#1f6b35]">
                        Returned {fmtSplit(sumOf("multi_returned"), sumOf("packs_returned"))}
                        {l.returned_at ? ` · ${fmtDateTime(l.returned_at)}` : ""}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-col items-end gap-1.5">
                      {status === "not-allocated" && (
                        <button
                          onClick={() => allocate(l)}
                          disabled={busy}
                          className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:border-accent disabled:opacity-60"
                        >
                          Allocate
                        </button>
                      )}
                      {status === "allocated" && (
                        <>
                          <div className="flex items-end gap-1.5">
                            {unitsOf(l.parts).hasBulk && (
                            <label className="flex flex-col items-end text-[10px] capitalize text-[var(--muted)]">
                              {unitsOf(l.parts).bulk}
                              <input
                                type="number"
                                step="1"
                                min="0"
                                placeholder="0"
                                value={pickMulti[l.id] ?? ""}
                                onChange={(e) => setPickMulti((prev) => ({ ...prev, [l.id]: e.target.value }))}
                                className="w-14 rounded-lg border border-[var(--border)] px-2 py-1.5 text-right text-xs"
                              />
                            </label>
                            )}
                            <label className="flex flex-col items-end text-[10px] capitalize text-[var(--muted)]">
                              {unitsOf(l.parts).hasBulk ? plural(unitsOf(l.parts).one, 2) : plural(unitsOf(l.parts).one, 2)}
                              <input
                                type="number"
                                step="1"
                                min="0"
                                placeholder="0"
                                value={pickPks[l.id] ?? ""}
                                onChange={(e) => setPickPks((prev) => ({ ...prev, [l.id]: e.target.value }))}
                                className="w-14 rounded-lg border border-[var(--border)] px-2 py-1.5 text-right text-xs"
                              />
                            </label>
                            <button
                              onClick={() => pick(l)}
                              disabled={busy}
                              className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60"
                            >
                              Confirm pick
                            </button>
                          </div>
                          {(() => {
                            // Exact pick: whole multis first, then only the leftover as loose packs (e.g. 17 packs, 5 per multi = 3 multis + 2 packs).
                            const ppm = Number(l.parts.pack_per_multi) || 0;
                            if (!unitsOf(l.parts).hasBulk || ppm <= 1 || needed <= 0) return null;
                            const loose = Math.max(0, Number(l.parts.pks) || 0);
                            const shelfMulti = Math.max(0, Number(l.parts.multi) || 0);
                            const m = Math.min(Math.floor(needed / ppm), shelfMulti);
                            const pk = needed - m * ppm;
                            return (
                              <button
                                onClick={() => pickGroup(l, m, pk)}
                                disabled={busy}
                                className="rounded-lg border border-accent px-3 py-1.5 text-xs font-medium disabled:opacity-60"
                                title={`${needed} packs needed. Shelf: ${Number(l.parts.multi) || 0} multis + ${loose} loose packs`}
                              >
                                Pick exactly {needed} packs ({fmtSplit(m, pk)}) · shelf has {loose} loose
                              </button>
                            );
                          })()}
                          <button onClick={() => deallocate(l)} disabled={busy} className="text-xs text-[var(--muted)] hover:underline">
                            Release allocation
                          </button>
                        </>
                      )}
                      {status === "picked" && (
                        <>
                          <div className="flex items-end gap-1.5">
                            {unitsOf(l.parts).hasBulk && (
                            <label className="flex flex-col items-end text-[10px] capitalize text-[var(--muted)]">
                              Back: {unitsOf(l.parts).bulk}
                              <input
                                type="number"
                                step="1"
                                min="0"
                                placeholder="0"
                                value={retMulti[l.id] ?? ""}
                                onChange={(e) => setRetMulti((prev) => ({ ...prev, [l.id]: e.target.value }))}
                                className="w-14 rounded-lg border border-[var(--border)] px-2 py-1.5 text-right text-xs"
                              />
                            </label>
                            )}
                            <label className="flex flex-col items-end text-[10px] capitalize text-[var(--muted)]">
                              {unitsOf(l.parts).hasBulk ? plural(unitsOf(l.parts).one, 2) : `Back: ${plural(unitsOf(l.parts).one, 2)}`}
                              <input
                                type="number"
                                step="1"
                                min="0"
                                placeholder="0"
                                value={retPks[l.id] ?? ""}
                                onChange={(e) => setRetPks((prev) => ({ ...prev, [l.id]: e.target.value }))}
                                className="w-14 rounded-lg border border-[var(--border)] px-2 py-1.5 text-right text-xs"
                              />
                            </label>
                            <button
                              onClick={() => returnStock(l)}
                              disabled={busy}
                              className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:border-accent disabled:opacity-60"
                            >
                              Return to stock
                            </button>
                          </div>
                          {(l.multi_returned > 0 || l.packs_returned > 0) && (
                            <button onClick={() => unreturn(l)} disabled={busy} className="text-xs text-[var(--muted)] hover:underline">
                              Undo return
                            </button>
                          )}
                          <button onClick={() => unpick(l)} disabled={busy} className="text-xs text-[var(--muted)] hover:underline">
                            Undo pick
                          </button>
                        </>
                      )}
                      {shortfall > 0 && status !== "picked" && showOrder && (
                        <>
                          <button
                            onClick={() => orderShortfall(l, shortfall)}
                            disabled={busy}
                            className="text-xs font-medium text-red-700 hover:underline disabled:opacity-60"
                          >
                            {drafts[l.part_id]
                              ? drafts[l.part_id].qty === shortfall
                                ? `On draft ${drafts[l.part_id].poNumber} · ${fmtPacks(shortfall)}`
                                : `Update draft ${drafts[l.part_id].poNumber} to ${fmtPacks(shortfall)}`
                              : `Order shortfall (${fmtPacks(shortfall)}${dupCount > 1 ? `, ${dupCount} lines combined` : ""})`}
                          </button>
                          {drafts[l.part_id] && (
                            <Link href={`/dashboard/purchase-orders/${drafts[l.part_id].poId}`} className="text-xs text-[var(--muted)] hover:underline">
                              Open draft {drafts[l.part_id].poNumber}
                            </Link>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
