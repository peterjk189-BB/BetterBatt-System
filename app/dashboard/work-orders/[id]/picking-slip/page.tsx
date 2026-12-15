import { quoteLabel } from "@/lib/quoteLabel";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { packsNeeded } from "@/lib/picking";
import { invoiceNotesForWo } from "@/lib/invoiceNotesForWo";
import PickingSlip from "./PickingSlip";
import ExtraStock from "./ExtraStock";
import ManualReturn from "./ManualReturn";
import { loadStockMethod } from "@/lib/stockMethod";

export default async function PickingSlipPage({ params }: { params: { id: string } }) {
  const supabase = await createClient();

  const [{ data: workOrder }, linesRes] = await Promise.all([
    supabase
      .from("work_orders")
      .select("id, wo_number, stock_delivery_date, projects(quote_number, revision_letter, lot_no, address, suburb, contact_name, contact_phone, customers(name))")
      .eq("id", params.id)
      .single(),
    supabase
      .from("work_order_lines")
      .select(
        "id, qty, note, part_id, allocated, allocated_at, picked, picked_at, multi_picked, packs_picked, parts(id, name, code, coverage_m2, pack_cost_ex_gst, supplier_id, stock_on_hand, multi, pks, pack_per_multi, is_stock_item, pack_unit, multi_unit)"
      )
      .eq("work_order_id", params.id)
      .order("sort_order"),
  ]);

  if (!workOrder) notFound();
  // Unit names need migration 0076; until it is run, fall back to the plain columns.
  let lines: any[] | null = linesRes.data;
  if (linesRes.error) {
    const retry = await supabase
      .from("work_order_lines")
      .select("id, qty, note, part_id, allocated, allocated_at, picked, picked_at, multi_picked, packs_picked, parts(id, name, code, coverage_m2, pack_cost_ex_gst, supplier_id, stock_on_hand, multi, pks, pack_per_multi, is_stock_item)")
      .eq("work_order_id", params.id)
      .order("sort_order");
    lines = retry.data;
  }

  // Returned-stock columns come from migration 0041; fetched separately so this page still works before it's run.
  const { data: returns } = await supabase
    .from("work_order_lines")
    .select("id, multi_returned, packs_returned, returned_at")
    .eq("work_order_id", params.id);
  const returnById: Record<string, any> = {};
  for (const r of (returns ?? []) as any[]) returnById[r.id] = r;
  // Leftover-from-site columns come from migration 0085; same approach.
  const { data: leftovers } = await supabase
    .from("work_order_lines")
    .select("id, leftover_multi, leftover_packs, leftover_at")
    .eq("work_order_id", params.id);
  const leftoverById: Record<string, any> = {};
  for (const r of (leftovers ?? []) as any[]) leftoverById[r.id] = r;
  // Pick note column comes from migration 0096; same approach.
  const { data: pickNotes } = await supabase.from("work_order_lines").select("id, pick_note").eq("work_order_id", params.id);
  const pickNoteById: Record<string, string | null> = {};
  for (const r of (pickNotes ?? []) as any[]) pickNoteById[r.id] = r.pick_note ?? null;
  const materialLines = (lines ?? [])
    .filter((l: any) => l.part_id && l.parts?.is_stock_item !== false)
    .map((l: any) => ({
      ...l,
      pick_note: pickNoteById[l.id] ?? null,
      multi_returned: Number(returnById[l.id]?.multi_returned) || 0,
      packs_returned: Number(returnById[l.id]?.packs_returned) || 0,
      returned_at: returnById[l.id]?.returned_at ?? null,
      leftover_multi: Number(leftoverById[l.id]?.leftover_multi) || 0,
      leftover_packs: Number(leftoverById[l.id]?.leftover_packs) || 0,
      leftover_at: leftoverById[l.id]?.leftover_at ?? null,
    }));
  const partIds = Array.from(new Set(materialLines.map((l: any) => l.part_id as string)));

  // What's reserved by OTHER jobs' picking slips, per part — so "available"
  // here reflects the whole business, not just this one work order.
  const { data: elsewhere } =
    partIds.length > 0
      ? await supabase
          .from("work_order_lines")
          .select("part_id, qty, parts(coverage_m2), work_orders!inner(archived)")
          .in("part_id", partIds)
          .eq("allocated", true)
          .eq("picked", false)
          .neq("work_order_id", params.id)
          .eq("work_orders.archived", false)
      : { data: [] as any[] };

  const reservedByPart: Record<string, number> = {};
  for (const row of (elsewhere ?? []) as any[]) {
    const coverage = row.parts?.coverage_m2 || 0;
    reservedByPart[row.part_id] = (reservedByPart[row.part_id] || 0) + packsNeeded(Number(row.qty) || 0, coverage);
  }

  // Shortfalls already sitting on a draft purchase order for this job.
  const onDraft: Record<string, { poId: string; poNumber: string; qty: number }> = {};
  {
    const { data: poLines } = await supabase
      .from("purchase_order_lines")
      .select("part_id, qty_pks, purchase_order_id, purchase_orders!inner(id, po_number, status, archived)")
      .eq("work_order_id", params.id);
    for (const r of (poLines ?? []) as any[]) {
      const po = Array.isArray(r.purchase_orders) ? r.purchase_orders[0] : r.purchase_orders;
      if (!po || po.status !== "Draft" || po.archived || !r.part_id) continue;
      onDraft[r.part_id] = { poId: po.id, poNumber: po.po_number || "PO", qty: Number(r.qty_pks) || 0 };
    }
  }

  // Supplier-delivery flag comes from migration 0071; read separately so this page works before it's run.
  const { data: sd } = await supabase.from("work_orders").select("supplier_delivery").eq("id", params.id).single();
  const supplierDelivery = !!(sd as any)?.supplier_delivery;
  // "Materials delivered" comes from migration 0073 (set when a site-delivery PO is ticked delivered).
  const { data: md } = await supabase.from("work_orders").select("materials_delivered_at").eq("id", params.id).single();
  const project = (workOrder as any).projects;
  // Delivery / pick-up choice (migration 0120).
  const sm = await loadStockMethod(supabase, params.id);
  const invoiceNotes = await invoiceNotesForWo(supabase, params.id);
  // Supply only picking slip (migration 0111): opened from the quote, so link back there instead of to a work order.
  const { data: so } = await supabase.from("work_orders").select("is_supply_order, project_id").eq("id", params.id).single();
  const supplyQuoteId = (so as any)?.is_supply_order ? ((so as any).project_id as string | null) : null;

  // Manual returns (migration 0089); empty before it is run.
  const mrRes = await supabase.from("wo_stock_returns").select("id, part_id, multi, packs, estimated, note, created_at").eq("work_order_id", params.id).order("created_at");
  const allMr = ((mrRes.data ?? []) as any[]).map((r) => ({ ...r, multi: Number(r.multi) || 0, packs: Number(r.packs) || 0 }));
  // Extra stock used (migration 0129) is stored as a negative return; shown in its own box.
  const manualRows = allMr.filter((r) => r.multi >= 0 && r.packs >= 0);
  const smRes = await supabase.from("wo_stock_returns").select("id, stock_moved").eq("work_order_id", params.id);
  const movedById: Record<string, boolean> = {};
  for (const r of (smRes.data ?? []) as any[]) movedById[r.id] = r.stock_moved !== false;
  const partInfo: Record<string, { cost: number; ppm: number }> = {};
  for (const l of materialLines as any[]) if (l.part_id) partInfo[l.part_id] = { cost: Number(l.parts?.pack_cost_ex_gst) || 0, ppm: Number(l.parts?.pack_per_multi) || 0 };
  const extraRows = allMr
    .filter((r) => r.multi < 0 || r.packs < 0)
    .map((r) => {
      const multi = -r.multi;
      const packs = -r.packs;
      const pi = partInfo[r.part_id] ?? { cost: 0, ppm: 0 };
      return { id: r.id, part_id: r.part_id, multi, packs, note: r.note, created_at: r.created_at, stock_moved: movedById[r.id] ?? true, cost: (multi * pi.ppm + packs) * pi.cost };
    });
  const extraCost = extraRows.reduce((a, r) => a + r.cost, 0);
  const returnParts = Array.from(new Map(materialLines.map((l: any) => [l.part_id, { id: l.part_id as string, name: l.parts?.name as string, pack_per_multi: Number(l.parts?.pack_per_multi) || 0 }])).values());

  return (
    <>
    <PickingSlip
      workOrder={{
        id: workOrder.id,
        wo_number: (workOrder as any).wo_number,
        address: project ? [(project.lot_no ? (/^lot\b/i.test(project.lot_no.trim()) ? project.lot_no.trim() : `Lot ${project.lot_no.trim()}`) : null), project.address, project.suburb].filter(Boolean).join(", ") : null,
        customerName: project?.customers?.name ?? null,
        contactName: project?.contact_name ?? null,
        contactPhone: project?.contact_phone ?? null,
        quoteNumber: project?.quote_number ? quoteLabel(project as any) : null,
        deliveryDate: (workOrder as any).stock_delivery_date ?? null,
        invoiceNotes,
        supplierDelivery,
        materialsDeliveredAt: (md as any)?.materials_delivered_at ?? null,
        supplyQuoteId,
        stockMethod: sm.method,
        stockTimeSlot: sm.timeSlot,
        stockMethodAvailable: sm.available,
        contractorName: sm.contractorName,
      }}
      lines={materialLines as any}
      reservedByPart={reservedByPart}
      onDraft={onDraft}
      extraCost={extraCost}
    />
    <ExtraStock workOrderId={workOrder.id} parts={returnParts} rows={extraRows} available={!mrRes.error && !smRes.error} />
    <ManualReturn workOrderId={workOrder.id} parts={returnParts} rows={manualRows} available={!mrRes.error} />
    </>
  );
}
