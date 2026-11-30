// Bill of materials (migration 0110).
//
// A product can use other stock items ("components"), e.g. "Taping of doors and windows" uses
// High tack tape at 1 LM of tape per LM taped. On a work order each component is saved as its own
// work_order_lines row with component_of = the task line it belongs to, so the picking slip,
// purchase order, stock and job costing treat it like any other stock line. Component lines have
// no contractor, no date and no pay: contractor views, pay, schedules, certificates and job m²
// leave them out (use isComponentLine / componentLineIds).

export type BomEntry = { component_part_id: string; qty_per_unit: number };
export type Bom = Record<string, BomEntry[]>;

/** Every product's components, keyed by the product. Empty before migration 0110 is run. */
export async function loadBom(supabase: any): Promise<Bom> {
  try {
    const { data, error } = await supabase.from("part_components").select("part_id, component_part_id, qty_per_unit");
    if (error || !data) return {};
    const bom: Bom = {};
    for (const r of data as any[]) {
      (bom[r.part_id] ||= []).push({ component_part_id: r.component_part_id, qty_per_unit: Number(r.qty_per_unit) || 0 });
    }
    return bom;
  } catch {
    return {};
  }
}

/** True for a bill-of-materials line (tape etc.) rather than a task line. */
export function isComponentLine(l: { component_of?: string | null } | null | undefined): boolean {
  return !!l?.component_of;
}

/**
 * Ids of component lines, for queries that select named columns (so they keep working before
 * migration 0110). Pass work order ids to narrow it; empty set before the migration is run.
 */
export async function componentLineIds(supabase: any, workOrderIds?: string[]): Promise<Set<string>> {
  try {
    let q = supabase.from("work_order_lines").select("id").not("component_of", "is", null);
    if (workOrderIds) {
      if (workOrderIds.length === 0) return new Set();
      q = q.in("work_order_id", workOrderIds);
    }
    const { data, error } = await q;
    if (error || !data) return new Set();
    return new Set((data as any[]).map((r) => r.id as string));
  } catch {
    return new Set();
  }
}

/** Component qty for a task line: task qty x qty per unit (in the component's own coverage unit, e.g. LM of tape). */
export function componentQty(taskQty: number, perUnit: number): number {
  return Math.round((Number(taskQty) || 0) * (Number(perUnit) || 0) * 100) / 100;
}

/** Single-unit name per product (roll, box, pack). Empty before migration 0076 is run. */
export async function loadPackUnits(supabase: any): Promise<Record<string, string>> {
  try {
    const { data, error } = await supabase.from("parts").select("id, pack_unit");
    if (error || !data) return {};
    return Object.fromEntries((data as any[]).filter((r) => r.pack_unit).map((r) => [r.id, String(r.pack_unit)]));
  } catch {
    return {};
  }
}
