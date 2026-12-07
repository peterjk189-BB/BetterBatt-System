import { quoteLabel } from "@/lib/quoteLabel";
import { loadPackUnits } from "@/lib/bom";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { invoiceNotesForWo } from "@/lib/invoiceNotesForWo";
import PickingSlipPrintView from "./PickingSlipPrintView";
import { loadStockMethod } from "@/lib/stockMethod";

export default async function PickingSlipPrintPage({ params }: { params: { id: string } }) {
  const supabase = await createClient();

  const [{ data: workOrder }, { data: lines }] = await Promise.all([
    supabase
      .from("work_orders")
      .select("id, wo_number, stock_delivery_date, projects(quote_number, revision_letter, lot_no, address, suburb, contact_name, contact_phone, customers(name))")
      .eq("id", params.id)
      .single(),
    supabase
      .from("work_order_lines")
      .select(
        "id, qty, note, part_id, picked, multi_picked, packs_picked, parts(name, code, coverage_m2, pack_per_multi, stock_on_hand, is_stock_item)"
      )
      .eq("work_order_id", params.id)
      .order("sort_order"),
  ]);

  if (!workOrder) notFound();

  const units = await loadPackUnits(supabase);
  const materialLines = (lines ?? [])
    .filter((l: any) => l.part_id && l.parts?.is_stock_item !== false)
    .map((l: any) => ({ ...l, parts: { ...l.parts, pack_unit: units[l.part_id] || null } }));
  const { data: sd } = await supabase.from("work_orders").select("supplier_delivery").eq("id", params.id).single();
  const { data: so } = await supabase.from("work_orders").select("is_supply_order").eq("id", params.id).single();
  const project = (workOrder as any).projects;
  const invoiceNotes = await invoiceNotesForWo(supabase, params.id);
  const sm = await loadStockMethod(supabase, params.id);

  return (
    <PickingSlipPrintView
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
        supplierDelivery: !!(sd as any)?.supplier_delivery,
        supplyOrder: !!(so as any)?.is_supply_order,
        stockMethod: sm.method,
        stockTimeSlot: sm.timeSlot,
        contractorName: sm.contractorName,
      }}
      lines={materialLines as any}
    />
  );
}
