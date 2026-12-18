import { buildPoPdf } from "@/lib/poPdf";

type EmailContact = { label?: string; email?: string; po?: boolean };

/** Loads a purchase order, renders its PDF, and works out who it should be emailed to. */
export async function loadPoPdf(supabase: any, id: string) {
  // select("*") so this works before or after the optional fuel-levy / supplier-address columns exist.
  const { data: po } = await supabase.from("purchase_orders").select("*, suppliers(*)").eq("id", id).single();
  if (!po) return null;
  // list_cost needs migration 0131 — fall back to the older columns until it is run.
  let { data: lines, error: linesErr } = await supabase
    .from("purchase_order_lines")
    .select("qty_pks, unit_cost, list_cost, parts(code, name)")
    .eq("purchase_order_id", id);
  if (linesErr) {
    ({ data: lines } = await supabase.from("purchase_order_lines").select("qty_pks, unit_cost, parts(code, name)").eq("purchase_order_id", id));
  }
  const sup = (po as any).suppliers || null;
  // Expiry of the supplier quote the PO is placed under (migration 0131), for the reference banner.
  if ((po as any).supplier_quote_id) {
    const { data: q } = await supabase.from("supplier_price_quotes").select("valid_to").eq("id", (po as any).supplier_quote_id).maybeSingle();
    (po as any).supplier_quote_valid_to = q?.valid_to ?? null;
  }
  const bytes = await buildPoPdf({ po: po as any, supplier: sup, lines: (lines ?? []) as any });

  const contacts: EmailContact[] = Array.isArray(sup?.email_contacts) ? sup.email_contacts : [];
  let to = contacts.filter((c) => c?.po && c.email).map((c) => c.email as string);
  if (to.length === 0) to = [sup?.po_email, sup?.email].filter(Boolean) as string[];
  to = Array.from(new Set(to.map((e) => e.trim()).filter(Boolean)));
  return { bytes, po, supplierName: (sup?.name as string) || "", to };
}
