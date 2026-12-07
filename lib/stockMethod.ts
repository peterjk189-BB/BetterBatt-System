// How a work order's stock leaves the warehouse (migration 0120).
export type StockMethod = "delivery" | "contractor_pickup" | "customer_pickup";

export const WAREHOUSE_ADDRESS = "23 Newcastle Road, Bayswater VIC";

export const STOCK_METHOD_LABELS: Record<StockMethod, string> = {
  delivery: "Delivery",
  contractor_pickup: "Contractor pick-up",
  customer_pickup: "Customer pick-up",
};

export function asStockMethod(v: unknown): StockMethod {
  return v === "contractor_pickup" || v === "customer_pickup" ? v : "delivery";
}

export function isPickup(m: StockMethod | null | undefined) {
  return m === "contractor_pickup" || m === "customer_pickup";
}

/** Reads the pick-up columns and the contractor's name; falls back quietly before migration 0120 is run. */
export async function loadStockMethod(supabase: any, workOrderId: string) {
  const res = await supabase.from("work_orders").select("stock_method, stock_time_slot, contractor_id, subcontractors(name)").eq("id", workOrderId).single();
  if (res.error) {
    const plain = await supabase.from("work_orders").select("contractor_id, subcontractors(name)").eq("id", workOrderId).single();
    const sub = Array.isArray(plain.data?.subcontractors) ? plain.data.subcontractors[0] : plain.data?.subcontractors;
    return { available: false, method: "delivery" as StockMethod, timeSlot: null as string | null, contractorName: (sub?.name as string) || null };
  }
  const d: any = res.data;
  const sub = Array.isArray(d?.subcontractors) ? d.subcontractors[0] : d?.subcontractors;
  return {
    available: true,
    method: asStockMethod(d?.stock_method),
    timeSlot: (d?.stock_time_slot as string | null) ?? null,
    contractorName: (sub?.name as string) || null,
  };
}
