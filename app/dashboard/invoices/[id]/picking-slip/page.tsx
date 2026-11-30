import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import InvoicePickingSlip from "./InvoicePickingSlip";

export default async function InvoicePickingSlipPage({ params }: { params: { id: string } }) {
  const supabase = await createClient();
  const [{ data: invoice }, linesRes] = await Promise.all([
    supabase.from("invoices").select("*, customers(name, contact_name, contact_phone, contact_email), projects(quote_number, revision_letter, lot_no, address, suburb, contact_name, contact_phone)").eq("id", params.id).single(),
    supabase
      .from("invoice_lines")
      .select("id, description, qty, part_id, fulfilment, picked, multi_picked, packs_picked, sort_order, parts(id, name, code, pack_per_multi, stock_on_hand, is_stock_item, pack_unit, multi_unit)")
      .eq("invoice_id", params.id)
      .order("sort_order"),
  ]);
  if (!invoice) notFound();
  // Unit names need migration 0076; until it is run, fall back to the plain columns.
  let lines: any[] | null = linesRes.data;
  if (linesRes.error) {
    const retry = await supabase
      .from("invoice_lines")
      .select("id, description, qty, part_id, fulfilment, picked, multi_picked, packs_picked, sort_order, parts(id, name, code, pack_per_multi, stock_on_hand, is_stock_item)")
      .eq("invoice_id", params.id)
      .order("sort_order");
    lines = retry.data;
  }
  // Spare packs put back (migration 0087) are fetched separately so this page still works before it's run.
  const { data: backRows } = await supabase.from("invoice_lines").select("id, packs_returned").eq("invoice_id", params.id);
  const backById: Record<string, number> = {};
  for (const r of (backRows ?? []) as any[]) backById[r.id] = Number(r.packs_returned) || 0;
  lines = (lines ?? []).map((l: any) => ({ ...l, packs_returned: backById[l.id] || 0 }));
  // Supply only quotes pick from the quote's own picking slip (migration 0111): leave those products off here so stock isn't taken twice.
  let onQuoteSlip: { woId: string; parts: Set<string> } | null = null;
  if ((invoice as any).project_id) {
    const { data: so } = await supabase
      .from("work_orders")
      .select("id, work_order_lines(part_id)")
      .eq("project_id", (invoice as any).project_id)
      .eq("is_supply_order", true)
      .eq("archived", false)
      .limit(1);
    const w = (so ?? [])[0] as any;
    if (w) onQuoteSlip = { woId: w.id, parts: new Set(((w.work_order_lines ?? []) as any[]).map((l) => l.part_id).filter(Boolean)) };
  }
  const pickable = ((lines ?? []) as any[]).filter((l) => l.fulfilment !== "supplier" && l.part_id && l.parts?.is_stock_item !== false);
  const shown = onQuoteSlip ? pickable.filter((l) => !onQuoteSlip!.parts.has(l.part_id)) : pickable;
  const skipped = pickable.length - shown.length;
  return (
    <>
      {onQuoteSlip && skipped > 0 && (
        <div className="mb-4 rounded-lg border border-[var(--border)] bg-[var(--card)] px-4 py-3 text-sm">
          {skipped} item{skipped === 1 ? " is" : "s are"} picked on the quote&apos;s supply only picking slip, so {skipped === 1 ? "it isn't" : "they aren't"} listed here.{" "}
          <Link href={`/dashboard/work-orders/${onQuoteSlip.woId}/picking-slip`} className="text-accent hover:underline">
            Open that picking slip
          </Link>
        </div>
      )}
      <InvoicePickingSlip invoice={invoice as any} lines={shown} />
    </>
  );
}
