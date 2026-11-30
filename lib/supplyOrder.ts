// Supply only picking slips (migration 0111) run on a hidden work_orders row (is_supply_order = true, numbered SO<quote>)
// so picking, stock, shortfall POs and job costing work as they do for work orders. They are not jobs for a contractor,
// so work order lists, pickers and counts leave them out with this. Empty before the migration is run.
export async function supplyOrderIds(supabase: any, opts: { openOnly?: boolean } = {}): Promise<Set<string>> {
  try {
    let q = supabase.from("work_orders").select("id").eq("is_supply_order", true);
    if (opts.openOnly) q = q.eq("archived", false).is("completed_date", null);
    const { data, error } = await q;
    if (error || !data) return new Set();
    return new Set((data as any[]).map((r) => r.id as string));
  } catch {
    return new Set();
  }
}
