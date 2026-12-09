import { createClient } from "@/lib/supabase/server";
import { supplyInstallCharge } from "@/lib/contractPricing";
import { redirect } from "next/navigation";
import { getEffectiveRole } from "@/lib/currentUser";
import WorkOrderEditor from "../WorkOrderEditor";
import { loadBom, loadPackUnits } from "@/lib/bom";
import { supplyPackPrice } from "@/lib/priceTiers";
import { unacceptedOptionLineIds } from "@/lib/quoteOptions";
import { pricedPart } from "@/lib/frozenPrices";

const isDeliveryItem = (name: string | undefined) => /delivery/i.test(name || "");

// Same total the customer saw on the quote: main lines less the customer's discount, plus the
// quote adjustment, plus any ACCEPTED options (each with its own discount/adjustment), then GST.
function computeQuoteTotal(
  project: { job_type: string; quote_markup: number; price_tier?: string | null; option_accepted?: string[] | null; option_adjust?: Record<string, number> | null; customers?: { discount_pct?: number | null } | null },
  lines: { part_id: string | null; qty_m2: number; contract_rate?: number | null; option_key?: string | null }[],
  partById: Record<string, { coverage_m2: number; supply_charge_per_pack: number; price_retail?: number | null; price_trade?: number | null; price_regency?: number | null; supply_install_rate_per_m2: number }>
) {
  const isSupplyOnly = project.job_type === "SUPPLY ONLY";
  const discountPct = Number(project.customers?.discount_pct || 0);
  const charge = (l: (typeof lines)[number]) => {
    const part = l.part_id ? pricedPart(partById[l.part_id], l as any) : undefined;
    if (!part) return 0;
    const packs = part.coverage_m2 > 0 ? Math.ceil(l.qty_m2 / part.coverage_m2) : 0;
    return isSupplyOnly ? packs * supplyPackPrice(part, project.price_tier) : supplyInstallCharge(l.qty_m2, part, l.contract_rate);
  };
  const main = lines.filter((l) => !l.option_key).reduce((a, l) => a + charge(l), 0);
  const mainDiscount = Math.round(main * (discountPct / 100) * 100) / 100;
  let subtotal = main - mainDiscount + Number(project.quote_markup || 0);
  for (const k of project.option_accepted ?? []) {
    const optLines = lines.filter((l) => l.option_key === k);
    if (!optLines.length) continue;
    subtotal += optLines.reduce((a, l) => a + charge(l), 0) * (1 - discountPct / 100) + Number(project.option_adjust?.[k] || 0);
  }
  return subtotal + subtotal * 0.1;
}

export default async function NewWorkOrderPage({
  searchParams,
}: {
  searchParams: { project_id?: string };
}) {
  const supabase = await createClient();
  const [{ data: projects }, { data: subs }, { data: labourItems }, { data: parts }, role] = await Promise.all([
    supabase
      .from("projects")
      .select("id, quote_number, revision_letter, address, suburb, job_type, quote_markup, customers(name)")
      .eq("archived", false)
      .order("quote_number", { ascending: false }),
    supabase.from("subcontractors").select("id, name, phone, email").eq("archived", false).order("name"),
    supabase.from("labour_items").select("*").eq("archived", false).order("code"),
    supabase.from("parts").select("id, name, coverage_m2, is_stock_item, supply_charge_per_pack, price_retail, price_trade, price_regency, supply_install_rate_per_m2, installer_rate_per_m2"),
    getEffectiveRole(),
  ]);
  // Contractors can't create work orders.
  if (role !== "admin" && role !== "office") redirect("/dashboard/work-orders");

  let prefill = null;
  let skippedOptionLines = 0;
  if (searchParams.project_id) {
    const [{ data: project }, { data: allLines }, excluded] = await Promise.all([
      supabase
        .from("projects")
        .select("*, customers(discount_pct)")
        .eq("id", searchParams.project_id)
        .single(),
      supabase.from("project_lines").select("*").eq("project_id", searchParams.project_id),
      unacceptedOptionLineIds(supabase),
    ]);
    const lines = (allLines ?? []).filter((l: any) => !excluded.has(l.id));
    // Lines left out because they sit in an Option the customer hasn't accepted (shown as a warning).
    skippedOptionLines = (allLines ?? []).length - lines.length;

    if (project) {
      const partById = Object.fromEntries((parts ?? []).map((p) => [p.id, p]));
      const total = computeQuoteTotal(project, lines ?? [], partById as any);
      const nonDeliveryLines = (lines ?? []).filter((l) => !isDeliveryItem(partById[l.part_id || ""]?.name));
      // Work order numbers are unique (archived ones still hold theirs), so suggest the next free one: QW1053, QW1053-2, ...
      const base = `QW${project.quote_number}${(project as any).revision_letter ? `-${(project as any).revision_letter}` : ""}`; // revised quote Q1073-A → QW1073-A
      const { data: taken } = await supabase.from("work_orders").select("wo_number").like("wo_number", `${base}%`);
      const used = new Set((taken ?? []).map((t: any) => t.wo_number));
      let woNumber = base;
      for (let n = 2; used.has(woNumber); n++) woNumber = `${base}-${n}`;
      prefill = {
        project_id: project.id,
        wo_number: woNumber,
        po_value: Math.round(total * 100) / 100,
        notes: ((project as any).contractor_notes as string | null) || "",
        // The quote's site supervisor (migration 0124) is copied onto the work order.
        site_supervisor_name: ((project as any).site_supervisor_name as string | null) || "",
        site_supervisor_phone: ((project as any).site_supervisor_phone as string | null) || "",
        site_supervisor_email: ((project as any).site_supervisor_email as string | null) || "",
        lines: [
          ...nonDeliveryLines.map((l) => ({
            part_id: l.part_id,
            qty: l.qty_m2,
            note: l.note,
          })),
          // Internal travel allowance from the quote: a contractor-pay line (1 x the amount), never on the customer's quote.
          ...(((project as any).travel_allowance ?? []) as { note?: string; amount?: number }[])
            .filter((t) => Number(t.amount))
            .map((t) => ({ part_id: null, qty: 1, rate: Number(t.amount), note: t.note ? `Travel allowance — ${t.note}` : "Travel allowance" })),
          // Non-compliance fee from the quote: work order only.
          ...(((project as any).non_compliance_fee && Number((project as any).non_compliance_fee.amount) > 0)
            ? [{
                part_id: null,
                qty: 1,
                rate: Number((project as any).non_compliance_fee.amount),
                note: (project as any).non_compliance_fee.note ? `Non-compliance fee — ${(project as any).non_compliance_fee.note}` : "Non-compliance fee",
              }]
            : []),
        ],
      };
    }
  }

  const [bom, packUnits] = await Promise.all([loadBom(supabase), loadPackUnits(supabase)]);
  return (
    <WorkOrderEditor
      workOrder={null}
      lines={prefill?.lines ?? []}
      prefillHeader={
        prefill
          ? {
              project_id: prefill.project_id,
              wo_number: prefill.wo_number,
              po_value: prefill.po_value,
              notes: prefill.notes,
              site_supervisor_name: prefill.site_supervisor_name,
              site_supervisor_phone: prefill.site_supervisor_phone,
              site_supervisor_email: prefill.site_supervisor_email,
            }
          : null
      }
      projects={(projects ?? []) as any}
      subs={subs ?? []}
      labourItems={labourItems ?? []}
      parts={parts ?? []}
      isAdmin={role === "admin"}
      skippedOptionLines={skippedOptionLines}
      bom={bom}
      packUnits={packUnits}
    />
  );
}
