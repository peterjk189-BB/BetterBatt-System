import { supplyOrderIds } from "@/lib/supplyOrder";
import type { WorkOrderOption } from "@/app/dashboard/swms/WorkOrderLink";

/**
 * Work orders an office/admin user can link a SWMS to: active jobs (newest first),
 * plus the one it's already linked to even if that's since been archived.
 * Supply only picking slips aren't jobs, so they're left out.
 */
export async function swmsWorkOrderOptions(supabase: any, currentId?: string | null): Promise<WorkOrderOption[]> {
  const cols = "id, wo_number, project_id, projects(address, suburb, customers(name)), subcontractors(name)";
  const [{ data }, supplyIds] = await Promise.all([
    supabase.from("work_orders").select(cols).eq("archived", false).order("created_at", { ascending: false }),
    supplyOrderIds(supabase),
  ]);
  const list = ((data ?? []) as any[]).filter((w) => !supplyIds.has(w.id));
  if (currentId && !list.some((w) => w.id === currentId)) {
    const { data: cur } = await supabase.from("work_orders").select(cols).eq("id", currentId).maybeSingle();
    if (cur) list.unshift(cur);
  }
  return list as WorkOrderOption[];
}
