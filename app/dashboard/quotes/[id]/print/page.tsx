import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import QuotePrintView from "./QuotePrintView";

export default async function QuotePrintPage({ params }: { params: { id: string } }) {
  const supabase = await createClient();
  const [{ data: project }, { data: lines }, { data: settings }] = await Promise.all([
    supabase
      .from("projects")
      .select("*, customers(name, discount_pct)")
      .eq("id", params.id)
      .single(),
    supabase
      .from("project_lines")
      .select("*, parts(name, coverage_m2, pack_unit, supply_charge_per_pack, price_retail, price_trade, price_regency, supply_install_rate_per_m2)")
      .eq("project_id", params.id)
      .order("sort_order"),
    supabase.from("company_settings").select("terms_and_conditions").eq("id", true).single(),
  ]);

  if (!project) notFound();

  return (
    <QuotePrintView
      project={project as any}
      lines={(lines ?? []) as any}
      termsAndConditions={settings?.terms_and_conditions ?? ""}
    />
  );
}
