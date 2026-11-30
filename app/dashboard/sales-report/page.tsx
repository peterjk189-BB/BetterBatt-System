import { redirect } from "next/navigation";
import { supplyOrderIds } from "@/lib/supplyOrder";
import { createClient } from "@/lib/supabase/server";
import { quoteTotals } from "@/lib/quoteTotals";
import { unacceptedOptionLineIds } from "@/lib/quoteOptions";
import { siteAddress } from "@/lib/siteAddress";
import SalesReport from "./SalesReport";

export const dynamic = "force-dynamic";

const DEFAULT_TARGET = 2750000;

/** Directors' weekly Sales Report (replaces the QuickBooks Excel dashboard). Admin and office users; only admins change the target. */
export default async function SalesReportPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: me } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (me?.role !== "admin" && me?.role !== "office") redirect("/dashboard");
  const canEditTarget = me?.role === "admin";

  // The server client reads every row in pages, so more than 1000 invoices are fine.
  const [invoices, invoiceLines, workOrders, projects, projectLines, settings, payments] = await Promise.all([
    supabase.from("invoices").select("id, invoice_number, project_id, kind, amount_ex_gst, total, status, invoice_date, bill_to_name, customers(name, category)"),
    supabase.from("invoice_lines").select("invoice_id, part_id, description, qty, line_ex, invoices(invoice_number, status, invoice_date, project_id, bill_to_name, customers(name))").not("part_id", "is", null),
    supabase.from("work_orders").select("id, wo_number, project_id, archived, completed_date, subcontractors(name), projects(quote_number, revision_letter, lot_no, address, suburb, customers(name, category))"),
    supabase.from("projects").select("*, customers(name, discount_pct)"),
    supabase
      .from("project_lines")
      .select("*, parts(coverage_m2, supply_charge_per_pack, supply_install_rate_per_m2, price_retail, price_trade, price_regency)"),
    supabase.from("company_settings").select("*").eq("id", true).maybeSingle(),
    supabase.from("invoice_payments").select("invoice_id, paid_on, amount, invoices(invoice_number, bill_to_name, customers(name))"),
  ]);

  // Quote values ex GST, the same sum as the quote page (options not accepted are left out).
  const excluded = await unacceptedOptionLineIds(supabase);
  const linesBy = new Map<string, any[]>();
  for (const l of (projectLines.data ?? []) as any[]) {
    if (excluded.has(l.id)) continue;
    linesBy.set(l.project_id, [...(linesBy.get(l.project_id) ?? []), l]);
  }
  const projectRows = ((projects.data ?? []) as any[]).map((p) => ({
    id: p.id,
    quote_number: p.quote_number,
    revision_letter: p.revision_letter ?? null,
    entry_date: p.entry_date,
    accepted_at: p.accepted_at ?? null,
    outcome: p.outcome ?? null,
    archived: p.archived,
    site: siteAddress(p),
    customer: p.customers?.name || "—",
    value: quoteTotals(p, linesBy.get(p.id) ?? []).ex,
  }));
  const quotes = projectRows;
  const supplyIds = await supplyOrderIds(supabase);
  const woRows = ((workOrders.data ?? []) as any[]).filter((w) => !supplyIds.has(w.id)).map((w) => ({ ...w, projects: w.projects ? { ...w.projects, site: siteAddress(w.projects) } : null }));

  const target = Number((settings.data as any)?.annual_sales_target) || DEFAULT_TARGET;
  const targetSaved = (settings.data as any)?.annual_sales_target !== undefined;
  const errors = [invoices, invoiceLines, workOrders, projects, payments].filter((r) => r.error).map((r) => r.error!.message);

  return (
    <SalesReport
      data={{
        invoices: (invoices.data ?? []) as any,
        invoiceLines: (invoiceLines.data ?? []) as any,
        workOrders: woRows as any,
        quotes,
      }}
      week={{
        invoices: (invoices.data ?? []) as any,
        invoiceLines: (invoiceLines.data ?? []) as any,
        workOrders: woRows as any,
        projects: projectRows,
        payments: (payments.data ?? []) as any,
      }}
      initialTarget={target}
      targetSaved={targetSaved}
      canEditTarget={canEditTarget}
      errors={errors}
    />
  );
}
