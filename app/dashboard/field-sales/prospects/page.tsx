import Link from "next/link";
import { fieldSalesContext } from "@/lib/fieldSalesServer";
import { ui, type Prospect } from "@/lib/fieldSales";
import { FieldHeader, SetupNote } from "../Shared";
import ProspectList from "./ProspectList";

export const dynamic = "force-dynamic";

/** Field Sales > Prospects: every builder being worked on, by stage. */
export default async function ProspectsPage({ searchParams }: { searchParams: { rep?: string } }) {
  const ctx = await fieldSalesContext(searchParams);
  const { supabase, staff, repId } = ctx;
  const header = (
    <FieldHeader
      title="Prospects"
      subtitle="Builders being worked on. A prospect becomes a customer when you convert it (usually when the first quote is accepted)."
      staff={staff}
      repId={repId}
      showRep={false}
      actions={
        <Link className={ui.btnPrimary} href={`/dashboard/field-sales/prospects/new?rep=${repId}`}>
          New prospect
        </Link>
      }
    />
  );
  if (!ctx.ready) return (<div>{header}<SetupNote error={ctx.setupError} /></div>);

  const [{ data: rows }, { data: visits }] = await Promise.all([
    supabase.from("sales_prospects").select("*").eq("archived", false).order("name"),
    supabase.from("sales_visits").select("prospect_id, visit_date").eq("status", "Done").not("prospect_id", "is", null),
  ]);
  const lastVisit: Record<string, string> = {};
  for (const v of (visits ?? []) as any[]) if (!lastVisit[v.prospect_id] || v.visit_date > lastVisit[v.prospect_id]) lastVisit[v.prospect_id] = v.visit_date;

  return (
    <div>
      {header}
      <ProspectList prospects={(rows ?? []) as Prospect[]} lastVisit={lastVisit} staff={staff} today={ctx.today} />
    </div>
  );
}
