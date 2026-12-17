import { notFound } from "next/navigation";
import { fieldSalesContext } from "@/lib/fieldSalesServer";
import { type Prospect } from "@/lib/fieldSales";
import { FieldHeader, SetupNote } from "../../Shared";
import ProspectRecord from "./ProspectRecord";

export const dynamic = "force-dynamic";

/** Sales Drive > one builder prospect (or /new for a new one). */
export default async function ProspectPage({ params, searchParams }: { params: { id: string }; searchParams: { rep?: string } }) {
  const ctx = await fieldSalesContext(searchParams);
  const { supabase, staff, repId, userId } = ctx;
  const isNew = params.id === "new";
  if (!ctx.ready) return (<div><FieldHeader title="Prospect" staff={staff} repId={repId} showRep={false} /><SetupNote error={ctx.setupError} /></div>);

  if (isNew) {
    return (
      <div>
        <FieldHeader title="New prospect" staff={staff} repId={repId} showRep={false} />
        <ProspectRecord prospect={null} contacts={[]} sites={[]} visits={[]} tasks={[]} customer={null} quotes={[]} staff={staff} userId={userId} repId={repId} today={ctx.today} />
      </div>
    );
  }

  const { data: prospect } = await supabase.from("sales_prospects").select("*").eq("id", params.id).maybeSingle();
  if (!prospect) notFound();
  const p = prospect as Prospect;
  const [{ data: contacts }, { data: sites }, { data: visits }, { data: tasks }, customerRes, quotesRes] = await Promise.all([
    supabase.from("sales_prospect_contacts").select("*").eq("prospect_id", p.id).order("created_at"),
    supabase.from("sales_sites").select("*").eq("prospect_id", p.id).order("created_at", { ascending: false }),
    supabase.from("sales_visits").select("*").eq("prospect_id", p.id).order("visit_date", { ascending: false }),
    supabase.from("crm_tasks").select("id, title, due_date, done, assigned_to").eq("prospect_id", p.id).order("due_date"),
    p.customer_id ? supabase.from("customers").select("id, name").eq("id", p.customer_id).maybeSingle() : Promise.resolve({ data: null }),
    p.customer_id
      ? supabase.from("projects").select("id, quote_number, revision_letter, outcome, entry_date, job_type").eq("customer_id", p.customer_id).eq("archived", false).order("entry_date", { ascending: false }).limit(20)
      : Promise.resolve({ data: [] }),
  ]);

  return (
    <div>
      <FieldHeader title={p.name} staff={staff} repId={repId} showRep={false} />
      <ProspectRecord
        prospect={p}
        contacts={(contacts ?? []) as any}
        sites={(sites ?? []) as any}
        visits={(visits ?? []) as any}
        tasks={(tasks ?? []) as any}
        customer={(customerRes as any).data ?? null}
        quotes={((quotesRes as any).data ?? []) as any}
        staff={staff}
        userId={userId}
        repId={repId}
        today={ctx.today}
      />
    </div>
  );
}
