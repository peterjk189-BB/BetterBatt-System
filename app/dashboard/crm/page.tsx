import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import CrmHome from "./CrmHome";
import { quoteTotals } from "@/lib/quoteTotals";
import { unacceptedOptionLineIds } from "@/lib/quoteOptions";

export const dynamic = "force-dynamic";

/** Quote value (ex GST, base quote without unaccepted options) for each quote linked to an open enquiry. */
async function quoteValuesFor(supabase: any, projectIds: string[]): Promise<Record<string, number>> {
  if (!projectIds.length) return {};
  const chunks: string[][] = [];
  for (let i = 0; i < projectIds.length; i += 60) chunks.push(projectIds.slice(i, i + 60));
  const parts = "parts(coverage_m2, supply_charge_per_pack, supply_install_rate_per_m2, price_retail, price_trade, price_regency)";
  const [projRes, lineRes, excluded] = await Promise.all([
    Promise.all(chunks.map((c) => supabase.from("projects").select("*, customers(discount_pct)").in("id", c))),
    Promise.all(chunks.map((c) => supabase.from("project_lines").select(`*, ${parts}`).in("project_id", c))),
    unacceptedOptionLineIds(supabase),
  ]);
  const linesBy = new Map<string, any[]>();
  for (const r of lineRes as any[])
    for (const l of (r.data ?? []) as any[]) {
      if (excluded.has(l.id)) continue;
      linesBy.set(l.project_id, [...(linesBy.get(l.project_id) ?? []), l]);
    }
  const out: Record<string, number> = {};
  for (const r of projRes as any[])
    for (const p of (r.data ?? []) as any[]) {
      try {
        out[p.id] = Math.round(quoteTotals(p, linesBy.get(p.id) ?? []).ex);
      } catch {
        /* leave it out: the list shows the enquiry's estimate instead */
      }
    }
  return out;
}

export default async function CrmPage({ searchParams }: { searchParams: { tab?: string } }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ data: leads }, { data: tasks }, { data: staff }, { data: customers }] = await Promise.all([
    supabase
      .from("crm_leads")
      .select("*, customers(name, category), projects(quote_number, revision_letter, outcome), site_visits(visit_number, status)")
      .eq("archived", false)
      .order("created_at", { ascending: false }),
    supabase
      .from("crm_tasks")
      .select("*, leads:crm_leads(name), customers(name)")
      .order("due_date", { ascending: true }),
    supabase.from("profiles").select("id, full_name, role").in("role", ["admin", "office"]).order("full_name"),
    supabase
      .from("customers")
      .select("id, name, category, contact_phone, checkin_every_days, last_contact_at, crm_owner_id")
      .eq("archived", false)
      .order("name"),
  ]);

  const openProjectIds = Array.from(
    new Set(((leads ?? []) as any[]).filter((l) => l.project_id && !["Won", "Lost"].includes(l.stage)).map((l) => l.project_id as string))
  );
  const quoteValues = await quoteValuesFor(supabase, openProjectIds);

  const tab = ["pipeline", "tasks", "accounts", "calendar"].includes(searchParams.tab || "") ? (searchParams.tab as "pipeline" | "tasks" | "accounts" | "calendar") : "today";

  return (
    <CrmHome
      userId={user.id}
      initialTab={tab}
      initialLeads={(leads ?? []) as any}
      initialTasks={(tasks ?? []) as any}
      staff={(staff ?? []) as any}
      customers={(customers ?? []) as any}
      quoteValues={quoteValues}
    />
  );
}
