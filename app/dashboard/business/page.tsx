import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import BusinessDashboard from "./BusinessDashboard";
import { unacceptedOptionLineIds } from "@/lib/quoteOptions";

export const dynamic = "force-dynamic";

export default async function BusinessPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: me } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (me?.role !== "admin") redirect("/dashboard");

  const [
    projects, projectLines, workOrders, woLines, labourItems, invoices, payments,
    invoiceLines, woReturns,
    swms, inspections, pos, poLines, stockParts, suppliers, subs,
  ] = await Promise.all([
    supabase
      .from("projects")
      .select("id, quote_number, revision_letter, job_type, outcome, entry_date, quote_markup, price_tier, archived, customers(name, discount_pct, category)"),
    supabase
      .from("project_lines")
      .select(
        "*, parts(coverage_m2, pack_cost_ex_gst, installer_rate_per_m2, supply_charge_per_pack, price_retail, price_trade, price_regency, supply_install_rate_per_m2)"
      ),
    supabase.from("work_orders").select("*"),
    supabase
      .from("work_order_lines")
      .select(
        "*, parts(coverage_m2, pack_cost_ex_gst, pack_per_multi, installer_rate_per_m2)"
      ),

    supabase.from("labour_items").select("id, contractor_rate"),
    supabase
      .from("invoices")
      .select("id, project_id, invoice_number, kind, amount_ex_gst, total, status, invoice_date, due_date, customers(name)"),
    supabase.from("invoice_payments").select("invoice_id, paid_on, amount"),
    // Materials sold on invoices (picked from the warehouse), and manual returns to stock. Empty if a migration is missing.
    supabase.from("invoice_lines").select("invoice_id, qty, part_id, picked, picked_at, multi_picked, packs_picked, packs_returned, invoices(status, project_id, invoice_date), parts(pack_cost_ex_gst, pack_per_multi)").not("part_id", "is", null),
    supabase.from("wo_stock_returns").select("work_order_id, multi, packs, created_at, parts(pack_cost_ex_gst, pack_per_multi)"),
    supabase.from("swms").select("id, status, archived, swms_number, work_order_id").not("work_order_id", "is", null),
    supabase
      .from("inspections")
      .select("id, inspection_number, status, result, parent_inspection_id, archived, work_order_id")
      .not("work_order_id", "is", null),
    supabase.from("purchase_orders").select("id, status, archived"),
    supabase.from("purchase_order_lines").select("purchase_order_id, qty_pks, unit_cost"),
    supabase.from("parts").select("stock_on_hand, pack_cost_ex_gst, supplier_id, archived"),
    supabase.from("suppliers").select("id, name"),
    supabase.from("subcontractors").select("name, insurance_expiry, archived"),
  ]);

  const excluded = await unacceptedOptionLineIds(supabase);
  const data = {
    projects: projects.data ?? [],
    projectLines: (projectLines.data ?? []).filter((l: any) => !excluded.has(l.id)),
    workOrders: workOrders.data ?? [],
    // Bill-of-materials lines (tape etc.) have no date of their own: cost them on their task line's date.
    woLines: (() => {
      const rows = (woLines.data ?? []) as any[];
      const dateById = new Map(rows.map((l) => [l.id, l.task_date]));
      return rows.map((l) => (l.component_of && !l.task_date ? { ...l, task_date: dateById.get(l.component_of) ?? null } : l));
    })(),
    invoiceLines: invoiceLines.error ? [] : invoiceLines.data ?? [],
    woReturns: woReturns.error ? [] : woReturns.data ?? [],
    labourItems: labourItems.data ?? [],
    invoices: invoices.data ?? [],
    payments: payments.data ?? [],
    swms: swms.data ?? [],
    inspections: inspections.data ?? [],
    pos: pos.data ?? [],
    poLines: poLines.data ?? [],
    stockParts: stockParts.data ?? [],
    suppliers: suppliers.data ?? [],
    subs: subs.data ?? [],
  };
  const errors = [projects, workOrders, woLines, invoices, payments, stockParts].filter((r) => r?.error).map((r) => r.error!.message);

  return <BusinessDashboard data={data as any} errors={errors} />;
}
