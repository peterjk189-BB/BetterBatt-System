import { notFound } from "next/navigation";
import { fieldSalesContext } from "@/lib/fieldSalesServer";
import { type Visit } from "@/lib/fieldSales";
import { SetupNote } from "../../Shared";
import VisitScreen from "./VisitScreen";

export const dynamic = "force-dynamic";

/** One stop: check in / check out on the phone and record how it went. */
export default async function VisitPage({ params }: { params: { id: string } }) {
  const ctx = await fieldSalesContext();
  if (!ctx.ready) return <SetupNote error={ctx.setupError} />;
  const { supabase } = ctx;
  const { data: visit } = await supabase.from("sales_visits").select("*, sales_prospects(name, stage, builder_type)").eq("id", params.id).maybeSingle();
  if (!visit) notFound();
  const v = visit as Visit;
  const [{ data: contacts }, { data: prospect }] = await Promise.all([
    v.prospect_id ? supabase.from("sales_prospect_contacts").select("id, name, role").eq("prospect_id", v.prospect_id).order("created_at") : Promise.resolve({ data: [] }),
    v.prospect_id ? supabase.from("sales_prospects").select("id, name, stage, owner_id").eq("id", v.prospect_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  return <VisitScreen visit={v} contacts={(contacts ?? []) as any} prospect={(prospect as any) ?? null} userId={ctx.userId} />;
}
