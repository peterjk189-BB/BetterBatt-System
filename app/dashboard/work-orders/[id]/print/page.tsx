import { notFound } from "next/navigation";
import { loadPackUnits } from "@/lib/bom";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import WorkOrderPrintView from "./WorkOrderPrintView";

export default async function WorkOrderPrintPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { contractor_id?: string; download?: string };
}) {
  const supabase = await createClient();
  const [{ data: workOrder }, { data: lines }] = await Promise.all([
    supabase
      .from("work_orders")
      .select(
        "id, wo_number, po_number, po_value, entry_date, completed_date, jsa_received, notes, contractor_id, projects(quote_number, revision_letter, lot_no, address, suburb, customers(name)), subcontractors(id, name, phone, email)"
      )
      .eq("id", params.id)
      .single(),
    supabase
      .from("work_order_lines")
      .select(
        "*, parts(name, installer_rate_per_m2, coverage_m2, is_stock_item), labour_items(code, description, contractor_rate), subcontractors(id, name, phone, email)"
      )
      .eq("work_order_id", params.id)
      .order("sort_order"),
  ]);

  if (!workOrder) notFound();

  // Bill-of-materials lines (tape etc.) aren't tasks of their own: show them under their task line as "Uses ... 3 rolls".
  const units = await loadPackUnits(supabase);
  const comps = ((lines ?? []) as any[]).filter((l) => l.component_of);
  const allLines = ((lines ?? []) as any[])
    .filter((l) => !l.component_of)
    .map((l) => ({
      ...l,
      uses: comps
        .filter((c) => c.component_of === l.id)
        .map((c) => {
          const cov = Number(c.parts?.coverage_m2) || 0;
          return { name: c.parts?.name || "Item", qty: cov > 0 ? Math.ceil((Number(c.qty) || 0) / cov - 1e-9) : Number(c.qty) || 0, unit: units[c.part_id] || "pack" };
        }),
    }));

  // Work out which contractor each line effectively belongs to (its own override,
  // or the work order's header contractor when it doesn't have one), and the
  // distinct set of contractors actually involved.
  const effectiveContractor = (l: any) => l.subcontractors || workOrder.subcontractors;
  const contractorMap = new Map<string, { id: string; name: string; phone: string | null; email: string | null }>();
  for (const l of allLines) {
    const c = effectiveContractor(l);
    if (c?.id) contractorMap.set(c.id, c);
  }
  const distinctContractors = Array.from(contractorMap.values());

  // More than one contractor on this work order: each one needs their own
  // separate printed/PDF document, so require picking which one first rather
  // than mixing their lines together on one page.
  if (distinctContractors.length > 1 && !searchParams.contractor_id) {
    return (
      <div className="mx-auto max-w-lg">
        <h1 className="text-xl font-bold">Choose a contractor</h1>
        <p className="mt-2 text-sm text-[var(--muted)]">
          This work order has lines split across more than one contractor. Pick which contractor's work order you
          want to print or download — each gets their own separate document.
        </p>
        <div className="mt-4 flex flex-col gap-2">
          {distinctContractors.map((c) => (
            <Link
              key={c.id}
              href={`/dashboard/work-orders/${params.id}/print?contractor_id=${c.id}${searchParams.download ? "&download=1" : ""}`}
              className="rounded-lg border border-[var(--border)] px-4 py-3 text-sm font-medium hover:border-accent"
            >
              {c.name}
            </Link>
          ))}
        </div>
        <Link
          href={`/dashboard/work-orders/${params.id}`}
          className="mt-4 inline-block text-sm text-[var(--muted)] hover:underline"
        >
          &larr; Back to work order
        </Link>
      </div>
    );
  }

  const activeContractorId = searchParams.contractor_id || distinctContractors[0]?.id || workOrder.contractor_id;
  const activeContractor = activeContractorId ? contractorMap.get(activeContractorId) : workOrder.subcontractors;

  // No contractor picked yet: show the unassigned lines (their contractor id is undefined, the work order's is null).
  const linesForContractor = allLines.filter((l) => (effectiveContractor(l)?.id ?? null) === (activeContractorId ?? null));

  // Site supervisor (migration 0124): its own query so printing still works before the migration is run.
  const { data: sv, error: svErr } = await supabase
    .from("work_orders")
    .select("site_supervisor_name, site_supervisor_phone, site_supervisor_email")
    .eq("id", params.id)
    .maybeSingle();

  const workOrderForView = { ...workOrder, ...(!svErr && sv ? sv : {}), subcontractors: activeContractor || workOrder.subcontractors };

  return <WorkOrderPrintView workOrder={workOrderForView as any} lines={linesForContractor as any} />;
}
