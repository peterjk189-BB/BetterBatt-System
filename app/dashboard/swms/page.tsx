import { createClient } from "@/lib/supabase/server";
import { getEffectiveRole } from "@/lib/currentUser";
import { getInstallerScope, inScope } from "@/lib/installerScope";
import SwmsList from "./SwmsList";

export default async function SwmsPage() {
  const supabase = await createClient();
  const role = await getEffectiveRole();
  const { data: records } = await supabase
    .from("swms")
    .select(
      "id, swms_number, created_by, job_date, job_type, status, builder_name, site_address, suburb, work_order_id, project_id, archived, work_orders(wo_number, subcontractors(name), projects(customers(name))), projects(quote_number, revision_letter, customers(name))"
    )
    .order("job_date", { ascending: false })
    .order("swms_number", { ascending: false });

  const staff = role === "admin" || role === "office";
  const scope = await getInstallerScope(supabase);
  const visible = (records ?? []).filter((r: any) => !scope || (!r.archived && inScope(scope, r)));
  // Subcontractor of whoever filled the SWMS in — used when it isn't linked to a work order.
  const creatorIds = Array.from(new Set(visible.map((r: any) => r.created_by).filter(Boolean)));
  const subByUser = new Map<string, string>();
  if (creatorIds.length) {
    const { data: profs } = await supabase
      .from("profiles")
      .select("id, subcontractors(name)")
      .in("id", creatorIds);
    for (const p of (profs ?? []) as any[]) {
      const name = p.subcontractors?.name;
      if (name) subByUser.set(p.id, name);
    }
  }

  const rows = visible.map((r: any) => {
    // Builder shown on the list: what was saved on the SWMS, else the customer on the linked work order / quote.
    const builder =
      (r.builder_name || "").trim() ||
      r.work_orders?.projects?.customers?.name ||
      r.projects?.customers?.name ||
      null;
    const subcontractor =
      r.work_orders?.subcontractors?.name || (r.created_by ? subByUser.get(r.created_by) : null) || null;
    const row = { ...r, builder_name: builder, subcontractor_name: subcontractor, work_orders:r.work_orders ? { wo_number: r.work_orders.wo_number } : null };
    return staff ? row : { ...row, projects: null };
  });
  return <SwmsList initial={rows as any} />;
}
