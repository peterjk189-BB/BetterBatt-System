import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { quoteTotals } from "@/lib/quoteTotals";
import { countedLines } from "@/lib/quoteOptions";
import { siteAddress } from "@/lib/siteAddress";
import { quoteLabel } from "@/lib/quoteLabel";
import { todayAU } from "@/lib/dates";
import { LOOKBACK_DAYS, acceptedDateOf, daysBetweenISO, loadUnallocated } from "@/lib/toAllocate";
import ToAllocateList, { type AllocRow } from "./ToAllocateList";

export const dynamic = "force-dynamic";

/** Operations > To allocate: accepted quotes waiting for a work order or picking slip. Office and admin users only. */
export default async function ToAllocatePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: me } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (me?.role !== "admin" && me?.role !== "office") redirect("/dashboard");

  const { projects, error } = await loadUnallocated(supabase, "*, customers(name, category, discount_pct)");
  const ids = projects.map((p: any) => p.id);

  const linesBy = new Map<string, any[]>();
  if (ids.length) {
    const q = supabase
      .from("project_lines")
      .select("*, parts(coverage_m2, is_stock_item, supply_charge_per_pack, supply_install_rate_per_m2, price_retail, price_trade, price_regency)");
    const { data: lines } = ids.length <= 120 ? await q.in("project_id", ids) : await q;
    const idSet = new Set(ids);
    for (const l of (lines ?? []) as any[]) {
      if (!idSet.has(l.project_id)) continue;
      linesBy.set(l.project_id, [...(linesBy.get(l.project_id) ?? []), l]);
    }
  }

  // Migration 0127 adds the hold columns; before it's run the list still works, without On hold / Not needed.
  const holdReady = projects.length === 0 ? null : "alloc_hold_until" in (projects[0] as any);

  const today = todayAU();
  const rows: AllocRow[] = (projects as any[]).map((p) => {
    const pl = countedLines(linesBy.get(p.id) ?? [], p.option_accepted);
    const accepted = acceptedDateOf(p);
    const m2 = pl.reduce((s, l) => s + (l.parts?.is_stock_item !== false && (l.parts?.coverage_m2 ?? 0) > 0 ? Number(l.qty_m2) || 0 : 0), 0);
    return {
      id: p.id,
      label: quoteLabel(p),
      customerId: p.customer_id ?? null,
      customer: p.customers?.name || p.contact_name || "—",
      customerPo: p.customer_po || null,
      site: siteAddress(p) || "—",
      supplyOnly: p.job_type === "SUPPLY ONLY",
      jobType: p.job_type || "",
      value: Math.round(quoteTotals(p, pl).ex * 100) / 100,
      m2: Math.round(m2),
      accepted,
      waiting: Math.max(0, daysBetweenISO(accepted, today)),
      holdUntil: p.alloc_hold_until ?? null,
      holdReason: p.alloc_hold_reason ?? null,
      holdNote: p.alloc_hold_note ?? null,
    };
  });

  return (
    <div>
      <h1 className="text-2xl font-bold">To allocate</h1>
      <p className="mt-1 text-sm text-[var(--muted)]">
        Accepted quotes waiting for a work order (install) or a picking slip (supply only). A quote leaves this list on its own once one is created.
        Quotes accepted more than {LOOKBACK_DAYS} days ago aren&apos;t shown.
      </p>
      {error && (
        <div className="mt-6 rounded-lg bg-[#fdecea] px-4 py-3 text-sm text-[#8a1c13]">Couldn&apos;t load the list: {error}</div>
      )}
      {holdReady === false && (
        <div className="mt-6 rounded-lg bg-[#fff4d6] px-4 py-3 text-sm text-[#7a5a0f]">
          On hold and Not needed aren&apos;t switched on yet. In Supabase, open the SQL Editor, run <b>0127_to_allocate.sql</b>, then reload this page.
        </div>
      )}
      <ToAllocateList rows={rows} today={today} holdReady={holdReady !== false} userId={user.id} />
    </div>
  );
}
