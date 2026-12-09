import { createClient } from "@/lib/supabase/server";
import { quoteTotals } from "@/lib/quoteTotals";
import NewInvoice from "./NewInvoice";
import { unacceptedOptionLineIds } from "@/lib/quoteOptions";
import { supplyPackPrice } from "@/lib/priceTiers";
import { pricedPart } from "@/lib/frozenPrices";

export default async function NewInvoicePage({ searchParams }: { searchParams: { project_id?: string; packs?: string; tier?: string } }) {
  const supabase = await createClient();
  const projSel = "id, quote_number, revision_letter, job_type, lot_no, address, suburb, quote_markup, customer_id, contact_email, contact_name, contact_phone, option_accepted, option_adjust, customers(name, discount_pct, payment_terms, contact_email)";
  const lineSel = "*, parts(id, code, name, coverage_m2, supply_charge_per_pack, supply_install_rate_per_m2";
  const loadProjects = (cols: string) =>
    supabase.from("projects").select(cols).in("outcome", ["Accepted", "Complete"]).eq("archived", false).order("quote_number", { ascending: false });
  const [pr, ln, { data: invoices, error: invErr }, { data: customers }] = await Promise.all([
    loadProjects(projSel + ", price_tier"),
    supabase.from("project_lines").select(lineSel + ", price_retail, price_trade, price_regency)"),
    supabase.from("invoices").select("project_id, amount_ex_gst, status, kind").neq("status", "Void"),
    supabase.from("customers").select("id, name, payment_terms").eq("archived", false).order("name"),
  ]);
  let projects: any[] | null = pr.data as any;
  let lines: any[] | null = ln.data as any;
  const problems: string[] = [];
  // Older databases may not have the newer price-tier columns yet: retry without them
  if (pr.error) {
    const retry = await loadProjects(projSel);
    projects = retry.data as any;
    if (retry.error) problems.push("Could not load quotes: " + retry.error.message);
  }
  if (ln.error) {
    const retry = await supabase.from("project_lines").select(lineSel + ")");
    lines = retry.data as any;
    if (retry.error) problems.push("Could not load quote lines: " + retry.error.message);
  }
  if (invErr) problems.push("The invoices table is missing - run migrations 0031, 0032 and 0033 in Supabase.");
  if (pr.error || ln.error) problems.push("Run migration 0027 in Supabase so price tiers are used in quote totals.");

  const excluded = await unacceptedOptionLineIds(supabase);
  lines = (lines ?? []).filter((l: any) => !excluded.has(l.id));

  const items = (projects ?? []).map((p: any) => {
    const t = quoteTotals(p, (lines ?? []).filter((l: any) => l.project_id === p.id) as any);
    const invoicedEx = (invoices ?? []).filter((i: any) => i.project_id === p.id).reduce((s: number, i: any) => s + Number(i.amount_ex_gst || 0), 0);
    // Supply only quotes are product sales: carry each product over as an invoice item (packs x pack price).
    const itemLines =
      p.job_type === "SUPPLY ONLY"
        ? (lines ?? [])
            .filter((l: any) => l.project_id === p.id && l.part_id && l.parts)
            .map((l: any) => {
              const packs = l.parts.coverage_m2 > 0 ? Math.ceil((Number(l.qty_m2) || 0) / l.parts.coverage_m2) : 0;
              return {
                part_id: l.part_id as string,
                description: `${l.parts.code ? l.parts.code + " - " : ""}${l.parts.name}`,
                qty: packs,
                unit_price: Math.round(supplyPackPrice(pricedPart(l.parts, l), p.price_tier) * 10000) / 10000,
              };
            })
            .filter((x: any) => x.qty > 0)
        : [];
    return {
      id: p.id,
      job_type: p.job_type as string,
      contact_name: (p.contact_name as string | null) ?? null,
      contact_phone: (p.contact_phone as string | null) ?? null,
      itemLines,
      quote_number: p.quote_number,
      lot_no: p.lot_no,
      address: p.address,
      suburb: p.suburb,
      customer_id: p.customer_id,
      customer_name: p.customers?.name ?? "",
      terms: p.customers?.payment_terms ?? null,
      quote_ex: Math.round(t.ex * 100) / 100,
      invoiced_ex: Math.round(invoicedEx * 100) / 100,
      customer_po: null as string | null,
    };
  });
  // The quote's Customer PO (migration 0125) fills in the invoice's Customer PO. Its own query, so this page
  // still loads before the migration is run.
  if (items.length) {
    const { data: pos, error: poErr } = await supabase.from("projects").select("id, customer_po").in("id", items.map((i) => i.id));
    if (!poErr) {
      const byId = new Map(((pos ?? []) as any[]).map((r) => [r.id, (r.customer_po as string | null) || null]));
      for (const i of items) i.customer_po = byId.get(i.id) ?? null;
    }
  }

  // Started from the pack calculator: ?packs=<partId>:<packs>,...&tier=retail. Becomes an item sale with those products filled in.
  let calcItems: { part_id: string; description: string; qty: number; unit_price: number }[] = [];
  if (searchParams.packs) {
    const tier = ["retail", "trade", "regency"].includes(searchParams.tier || "") ? searchParams.tier! : "retail";
    const wanted = searchParams.packs.split(",").map((x) => x.split(":")).filter(([id, n]) => id && Number(n) > 0);
    if (wanted.length) {
      const { data: ps } = await supabase.from("parts").select("*").in("id", wanted.map(([id]) => id));
      const byId = new Map(((ps ?? []) as any[]).map((p) => [p.id, p]));
      calcItems = wanted
        .filter(([id]) => byId.has(id))
        .map(([id, n]) => {
          const p = byId.get(id);
          return { part_id: id, description: `${p.code ? p.code + " - " : ""}${p.name}`, qty: Math.round(Number(n)), unit_price: Math.round(supplyPackPrice(p, tier) * 10000) / 10000 };
        });
    }
  }

  return <NewInvoice quotes={items} customers={(customers ?? []) as any} initialProjectId={searchParams.project_id ?? ""} problems={problems} calcItems={calcItems} />;
}
