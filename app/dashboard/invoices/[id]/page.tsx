import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import InvoiceEditor from "./InvoiceEditor";

export default async function InvoicePage({ params }: { params: { id: string } }) {
  const supabase = await createClient();
  const [{ data: invoice }, { data: payments }, { data: lines }, partsRes, { data: suppliers }] = await Promise.all([
    supabase
      .from("invoices")
      .select("*, customers(*), projects(id, quote_number, revision_letter, lot_no, address, suburb, contact_email, contact_name, contact_phone)")
      .eq("id", params.id)
      .single(),
    supabase.from("invoice_payments").select("*").eq("invoice_id", params.id).order("paid_on"),
    supabase.from("invoice_lines").select("*").eq("invoice_id", params.id).order("sort_order"),
    supabase
      .from("parts")
      .select("id, code, name, supply_charge_per_pack, price_retail, price_trade, price_regency, pack_cost_ex_gst, supplier_id, is_stock_item, pack_per_multi, stock_on_hand, pack_unit, multi_unit")
      .eq("archived", false)
      .order("name"),
    supabase.from("suppliers").select("id, name").order("name"),
  ]);
  if (!invoice) notFound();
  // The quote's Customer PO (migration 0125), offered when this invoice's PO is blank. Its own query so the page
  // still loads before the migration is run.
  let quotePo: string | null = null;
  if ((invoice as any).project_id) {
    const { data: qp, error: qpErr } = await supabase.from("projects").select("customer_po").eq("id", (invoice as any).project_id).maybeSingle();
    if (!qpErr) quotePo = ((qp as any)?.customer_po as string | null) || null;
  }
  // Unit names need migration 0076; until it is run, fall back to the plain columns.
  let parts: any[] | null = partsRes.data;
  if (partsRes.error) {
    const retry = await supabase
      .from("parts")
      .select("id, code, name, supply_charge_per_pack, price_retail, price_trade, price_regency, pack_cost_ex_gst, supplier_id, is_stock_item, pack_per_multi, stock_on_hand")
      .eq("archived", false)
      .order("name");
    parts = retry.data;
  }
  // Numbers of the purchase orders already raised from this invoice's lines (migration 0053 adds po_id).
  const poIds = Array.from(new Set(((lines ?? []) as any[]).map((l) => l.po_id).filter(Boolean)));
  const { data: poRows } = poIds.length ? await supabase.from("purchase_orders").select("id, po_number").in("id", poIds) : { data: [] as any[] };
  const poNumbers = Object.fromEntries(((poRows ?? []) as any[]).map((r) => [r.id, r.po_number || "PO"]));
  // Credit notes (migration 0105): the invoice a credit note is for, or the credit notes raised on this invoice.
  let original: { id: string; invoice_number: number } | null = null;
  let credits: any[] = [];
  if ((invoice as any).credit_of) {
    const { data: o } = await supabase.from("invoices").select("id, invoice_number").eq("id", (invoice as any).credit_of).single();
    original = (o as any) ?? null;
  } else if ((invoice as any).credit_of !== undefined) {
    const { data: c } = await supabase.from("invoices").select("id, invoice_number, total, status").eq("credit_of", params.id).order("invoice_number");
    credits = (c ?? []) as any[];
  }
  return (
    <InvoiceEditor
      original={original}
      credits={credits}
      invoice={invoice as any}
      payments={(payments ?? []) as any}
      initialLines={(lines ?? []) as any}
      parts={(parts ?? []) as any}
      suppliers={(suppliers ?? []) as any}
      initialPoNumbers={poNumbers}
      quotePo={quotePo}
    />
  );
}
