import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import CompanyDocuments from "./CompanyDocuments";
import type { CompanyDocument } from "@/lib/companyDocs";

export const dynamic = "force-dynamic";

/** Company Documents: Better Batt's own insurance certificates and business papers. Office and admin users only. */
export default async function CompanyDocumentsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: me } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (me?.role !== "admin" && me?.role !== "office") redirect("/dashboard");

  const [{ data: docs, error }, { data: sends }] = await Promise.all([
    supabase.from("company_documents").select("*").order("created_at", { ascending: false }),
    supabase.from("company_document_sends").select("*, customers(name)").order("sent_at", { ascending: false }).limit(25),
  ]);

  return (
    <div>
      <h1 className="text-2xl font-bold">Company Documents</h1>
      <p className="mt-1 text-sm text-[var(--muted)]">
        Better Batt&apos;s own insurance certificates and business papers. Builders often ask for the public liability certificate of currency: send it from here,
        from the customer&apos;s record, or tick &ldquo;Attach our public liability certificate&rdquo; when emailing a quote.
      </p>
      {error ? (
        <div className="mt-6 rounded-lg bg-[#fff4d6] px-4 py-3 text-sm text-[#7a5a0f]">
          The database hasn&apos;t been set up for this page yet. In Supabase, open the SQL Editor, run <b>0126_company_documents.sql</b>, then reload this page.
          <div className="mt-1 text-xs opacity-80">({error.message})</div>
        </div>
      ) : (
        <CompanyDocuments
          initialDocs={(docs ?? []) as CompanyDocument[]}
          initialSends={((sends ?? []) as any[]).map((s) => ({ ...s, customer_name: s.customers?.name || null }))}
        />
      )}
    </div>
  );
}
