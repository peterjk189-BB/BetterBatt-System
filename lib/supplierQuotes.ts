// Supplier price quotes (migration 0131): special pack prices a supplier has agreed under a quote number,
// which has to be quoted on the PO to be charged those prices.

export type SupplierQuote = {
  id: string;
  supplier_id: string;
  quote_number: string;
  reference: string | null;
  quote_date: string | null;
  valid_to: string | null;
  notes: string | null;
  archived: boolean;
};

export type SupplierQuotePrice = {
  id?: string;
  quote_id?: string;
  part_id: string;
  list_price: number | null;
  quote_price: number;
};

/** "Quote 20080425 · Maple Living prices" — what goes on the PO for the supplier to apply. */
export function quoteRefText(q: Pick<SupplierQuote, "quote_number" | "reference">): string {
  return [`Quote ${q.quote_number}`, q.reference?.trim()].filter(Boolean).join(" · ");
}

/** A quote is usable on an order dated `onDate` (YYYY-MM-DD) when not archived and not past its valid-to date. */
export function quoteIsCurrent(q: Pick<SupplierQuote, "archived" | "valid_to">, onDate: string): boolean {
  if (q.archived) return false;
  return !q.valid_to || !onDate || onDate <= q.valid_to;
}

/** Discount of a unit cost off its list price, in dollars and as a fraction; null when there's nothing to compare. */
export function discountOf(list: number | null | undefined, cost: number | null | undefined): { amount: number; pct: number } | null {
  const l = Number(list) || 0;
  const c = Number(cost) || 0;
  if (l <= 0 || c <= 0 || Math.abs(l - c) < 0.00005) return null;
  return { amount: l - c, pct: (l - c) / l };
}

export const fmtPct = (f: number) => `${(f * 100).toFixed(1)}%`;

export function fmtDateAU(d: string | null | undefined): string {
  if (!d) return "";
  const [y, m, day] = d.slice(0, 10).split("-");
  return y && m && day ? `${day}/${m}/${y}` : d;
}

/** Loads a supplier's quotes with their prices (empty until migration 0131 is run). */
export async function loadSupplierQuotes(supabase: any, supplierId: string): Promise<{ quote: SupplierQuote; prices: SupplierQuotePrice[] }[]> {
  if (!supplierId) return [];
  const { data, error } = await supabase
    .from("supplier_price_quotes")
    .select("*, supplier_quote_prices(id, quote_id, part_id, list_price, quote_price)")
    .eq("supplier_id", supplierId)
    .order("quote_date", { ascending: false });
  if (error || !data) return [];
  return (data as any[]).map((r) => {
    const { supplier_quote_prices, ...quote } = r;
    return { quote: quote as SupplierQuote, prices: ((supplier_quote_prices ?? []) as any[]).map((p) => ({ ...p, list_price: p.list_price == null ? null : Number(p.list_price), quote_price: Number(p.quote_price) })) };
  });
}
