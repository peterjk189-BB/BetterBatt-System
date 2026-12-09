import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getEffectiveRole, getEffectiveCanUnlockQuotes } from "@/lib/currentUser";
import QuoteEditor from "../QuoteEditor";
import { quoteTotals } from "@/lib/quoteTotals";
import { quoteLabel } from "@/lib/quoteLabel";
import type { SiteUnit } from "../QuoteSiteUnits";

export default async function QuotePage({ params }: { params: { id: string } }) {
  const supabase = await createClient();
  const [{ data: project }, { data: lines }, { data: customers }, { data: parts }, role, { data: workOrders }, siteVisitsRes] = await Promise.all([
    supabase.from("projects").select("*").eq("id", params.id).single(),
    supabase.from("project_lines").select("*").eq("project_id", params.id).order("sort_order"),
    supabase.from("customers").select("*").eq("archived", false).order("name"),
    supabase.from("parts").select("*").eq("archived", false).order("name"),
    getEffectiveRole(),
    supabase
      .from("work_orders")
      .select("id, wo_number, entry_date, completed_date, authorised_at, subcontractors(name)")
      .eq("project_id", params.id)
      .eq("archived", false)
      .order("created_at"),
    supabase
      .from("site_visits")
      .select("id, visit_number, visit_date, visit_time, status, visit_type, notes")
      .eq("project_id", params.id)
      .eq("archived", false)
      .order("visit_date", { ascending: false }),
  ]);

  if (!project) notFound();
  const canUnlock = await getEffectiveCanUnlockQuotes();

  // Lines can point at a product that has since been archived in Inventory (e.g. replaced by a newer
  // version). Load those too, so the line still shows its product instead of a blank picker.
  const activeIds = new Set((parts ?? []).map((p: any) => p.id));
  const missingIds = Array.from(new Set((lines ?? []).map((l: any) => l.part_id).filter((id: string | null) => id && !activeIds.has(id))));
  let archivedParts: any[] = [];
  if (missingIds.length > 0) {
    const { data } = await supabase.from("parts").select("*").in("id", missingIds);
    archivedParts = ((data ?? []) as any[]).map((p) => ({ ...p, name: `${p.name} (archived)` }));
  }

  // The hidden supply-only picking slip (migration 0111) isn't a work order: keep it out of the quote's work order list.
  const { data: soRows } = await supabase.from("work_orders").select("id").eq("project_id", params.id).eq("is_supply_order", true);
  const supplyIds = new Set(((soRows ?? []) as any[]).map((r) => r.id as string));
  // Other units on the same site (migration 0115): quotes copied from one another with "Duplicate for other units".
  let siteUnits: SiteUnit[] = [];
  const group = (project as any).site_group as string | null | undefined;
  if (group) {
    const { data: sib } = await supabase
      .from("projects")
      .select("id, quote_number, revision_letter, lot_no, address, suburb, outcome, accepted_at, job_type, quote_markup, price_tier, option_accepted, option_adjust, customers(discount_pct)")
      .eq("site_group", group)
      .eq("archived", false)
      .neq("outcome", "Superseded")
      .order("quote_number");
    const sibs = (sib ?? []) as any[];
    if (sibs.length > 1) {
      const { data: sl } = await supabase
        .from("project_lines")
        .select("project_id, qty_m2, contract_rate, part_id, price_snapshot, option_key, parts(coverage_m2, supply_charge_per_pack, supply_install_rate_per_m2, price_retail, price_trade, price_regency)")
        .in("project_id", sibs.map((s) => s.id));
      siteUnits = sibs.map((s) => {
        const accepted: string[] = s.option_accepted ?? [];
        const own = ((sl ?? []) as any[]).filter((l) => l.project_id === s.id && (!l.option_key || accepted.includes(l.option_key)));
        return {
          id: s.id,
          label: quoteLabel(s),
          lot_no: s.lot_no,
          address: s.address,
          suburb: s.suburb,
          outcome: s.outcome,
          accepted: !!s.accepted_at,
          total: quoteTotals(s, own).total,
        };
      });
    }
  }

  return (
    <QuoteEditor
      siteUnits={siteUnits}
      project={project}
      lines={lines ?? []}
      customers={customers ?? []}
      parts={[...(parts ?? []), ...archivedParts]}
      workOrders={((workOrders ?? []) as any[]).filter((w) => !supplyIds.has(w.id)) as any}
      siteVisits={((siteVisitsRes as any)?.data ?? []) as any}
      isAdmin={role === "admin"}
      canUnlock={canUnlock}
      crmEnabled={role === "admin" || role === "office"}
    />
  );
}
