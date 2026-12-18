import { createClient } from "@/lib/supabase/server";
import SupplierQuotesManager from "./SupplierQuotesManager";

export default async function SupplierPricingPage() {
  const supabase = await createClient();
  const [{ data: suppliers }, { data: parts }, quotesRes] = await Promise.all([
    supabase.from("suppliers").select("id, name").eq("archived", false).order("name"),
    supabase.from("parts").select("id, code, name, supplier_id, pack_cost_ex_gst").eq("archived", false).order("name"),
    supabase
      .from("supplier_price_quotes")
      .select("*, supplier_quote_prices(id, quote_id, part_id, list_price, quote_price)")
      .order("quote_date", { ascending: false }),
  ]);
  return (
    <SupplierQuotesManager
      suppliers={suppliers ?? []}
      parts={(parts ?? []) as any}
      quotes={(quotesRes.data ?? []) as any}
      needsMigration={!!quotesRes.error}
    />
  );
}
