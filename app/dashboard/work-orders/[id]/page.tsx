import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getEffectiveRole, getEffectiveSubcontractorId } from "@/lib/currentUser";
import ContractorWorkOrder from "../ContractorWorkOrder";
import WorkOrderEditor from "../WorkOrderEditor";
import { componentLineIds, loadBom, loadPackUnits } from "@/lib/bom";

export default async function WorkOrderPage({ params }: { params: { id: string } }) {
  const supabase = await createClient();

  // A supply only picking slip (migration 0111) has no work order screen: go straight to the picking slip.
  {
    const { data: so } = await supabase.from("work_orders").select("is_supply_order").eq("id", params.id).maybeSingle();
    if ((so as any)?.is_supply_order) redirect(`/dashboard/work-orders/${params.id}/picking-slip`);
  }

  // Contractors get a read-only view of the job plus a form to add extra items (the office approves them).
  if ((await getEffectiveRole()) === "installer") {
    const subId = await getEffectiveSubcontractorId();
    const [{ data: wo }, { data: cLines }, { data: cExtras }, { data: cSwms }, { data: cIns }] = await Promise.all([
      supabase.from("work_orders").select("id, wo_number, notes, projects(id, address, suburb)").eq("id", params.id).single(),
      (async () => {
        // "rate" only exists once migration 0045 is run: fall back to the product's rate without it.
        const sel = "id, part_id, qty, task_date, task_time, completed, note, subcontractor_id, parts(name, installer_rate_per_m2, coverage_m2, is_stock_item)";
        const r = await supabase.from("work_order_lines").select(sel + ", rate").eq("work_order_id", params.id).order("sort_order");
        if (!r.error) return r;
        return supabase.from("work_order_lines").select(sel).eq("work_order_id", params.id).order("sort_order");
      })(),
      supabase.from("work_order_extras").select("id, description, qty, note, work_date, status, decision_note").eq("work_order_id", params.id).order("created_at"),
      supabase.from("swms").select("id, swms_number, status, archived").eq("work_order_id", params.id),
      loadWoInspections(supabase, params.id),
    ]);
    if (!wo) notFound();
    // Bill-of-materials lines (tape etc.) are office-only.
    const compIds = await componentLineIds(supabase, [params.id]);
    // Contractors cannot read the Inventory (parts) table, so the product name, packs and coverage on their lines come back empty.
    // Look up just those products with the admin client, only for lines already returned for this work order.
    const cLinesFull = ((cLines ?? []) as any[]).map((l) => ({ ...l }));
    const needPartIds = Array.from(new Set(cLinesFull.filter((l) => l.part_id && !l.parts).map((l) => l.part_id as string)));
    if (needPartIds.length) {
      const { data: pr } = await createAdminClient()
        .from("parts")
        .select("id, name, installer_rate_per_m2, coverage_m2, is_stock_item")
        .in("id", needPartIds);
      const byId = new Map(((pr ?? []) as any[]).map((x) => [x.id, x]));
      for (const l of cLinesFull) {
        if (l.part_id && !l.parts) {
          const x = byId.get(l.part_id);
          if (x) l.parts = { name: x.name, installer_rate_per_m2: x.installer_rate_per_m2, coverage_m2: x.coverage_m2, is_stock_item: x.is_stock_item };
        }
      }
    }
    // Bill-of-materials items (tape rolls etc.) under each line. Contractors can't read those lines themselves
    // (they have no contractor), so fetch them with the admin client for this contractor's lines only.
    const visibleIds = cLinesFull.filter((l) => !compIds.has(l.id)).map((l) => l.id as string);
    if (visibleIds.length) {
      const admin = createAdminClient();
      const { data: compRows, error: compErr } = await admin
        .from("work_order_lines")
        .select("component_of, part_id, qty, parts(name, coverage_m2)")
        .eq("work_order_id", params.id)
        .in("component_of", visibleIds);
      if (!compErr && compRows?.length) {
        const units = await loadPackUnits(admin);
        for (const l of cLinesFull) {
          const mine = (compRows as any[]).filter((c) => c.component_of === l.id);
          if (!mine.length) continue;
          l.uses = mine.map((c) => {
            const p = Array.isArray(c.parts) ? c.parts[0] : c.parts;
            const cov = Number(p?.coverage_m2) || 0;
            return { name: p?.name || "Item", qty: cov > 0 ? Math.ceil((Number(c.qty) || 0) / cov - 1e-9) : Number(c.qty) || 0, unit: units[c.part_id] || "pack" };
          });
        }
      }
    }
    // Optional tax invoicing: only shown to contractors the office has switched it on for.
    let invoicing: { enabled: boolean; invoices: { id: string; invoice_number: string; status: string }[] } | undefined;
    if (subId) {
      const { data: s } = await supabase.from("subcontractors").select("invoicing_enabled").eq("id", subId).single();
      if ((s as any)?.invoicing_enabled) {
        const { data: inv } = await supabase.from("contractor_invoices").select("id, invoice_number, status").eq("work_order_id", params.id).eq("subcontractor_id", subId).order("seq");
        invoicing = { enabled: true, invoices: (inv ?? []) as any };
      }
    }
    // Contractors can't read quotes (projects), so the site address comes back empty: fetch just this job's address.
    let proj = (wo as any).projects;
    if (!proj) {
      const { data: w } = await createAdminClient().from("work_orders").select("projects(id, address, suburb)").eq("id", params.id).maybeSingle();
      proj = (w as any)?.projects ?? null;
    }
    // Site supervisor (migration 0124): its own query so the page still loads before the migration is run.
    let supervisor: { name: string; phone: string; email: string } | null = null;
    {
      const { data: sv, error: svErr } = await supabase
        .from("work_orders")
        .select("site_supervisor_name, site_supervisor_phone, site_supervisor_email")
        .eq("id", params.id)
        .maybeSingle();
      if (!svErr && sv) {
        const r = sv as any;
        supervisor = { name: r.site_supervisor_name || "", phone: r.site_supervisor_phone || "", email: r.site_supervisor_email || "" };
      }
    }
    // Files the office ticked "Contractor" on the quote (needs migration 0088; just empty before it is run).
    let shared: { id: string; name: string; path: string; pdf: boolean; url: string }[] = [];
    if (proj?.id) {
      const { data: att } = await supabase
        .from("attachments")
        .select("id, storage_path, file_name")
        .eq("project_id", proj.id)
        .eq("share_with_contractor", true)
        .order("created_at");
      const rows = (att ?? []) as any[];
      if (rows.length) {
        const { data: signed } = await supabase.storage.from("attachments").createSignedUrls(rows.map((r) => r.storage_path), 3600);
        const urlBy = new Map((signed ?? []).map((s: any) => [s.path, s.signedUrl]));
        shared = rows
          .filter((r) => urlBy.get(r.storage_path))
          .map((r) => ({ id: r.id, name: r.file_name || "File", path: r.storage_path, pdf: /\.pdf$/i.test(r.file_name || r.storage_path), url: urlBy.get(r.storage_path) as string }));
      }
    }
    return (
      <ContractorWorkOrder
        workOrder={{ id: (wo as any).id, wo_number: (wo as any).wo_number, notes: (wo as any).notes }}
        site={[proj?.address, proj?.suburb].filter(Boolean).join(", ")}
        lines={cLinesFull.filter((l) => !compIds.has(l.id) && (!subId || !l.subcontractor_id || l.subcontractor_id === subId)) as any}
        extras={(cExtras ?? []) as any}
        subcontractorId={subId}
        progress={{ swms: (cSwms ?? []) as any, inspections: (cIns ?? []) as any }}
        invoicing={invoicing}
        sharedFiles={shared}
        supervisor={supervisor}
      />
    );
  }

  const [
    { data: workOrder },
    { data: lines },
    { data: projects },
    { data: subs },
    { data: labourItems },
    { data: parts },
    { data: swms },
    { data: inspections },
    role,
  ] = await Promise.all([
    supabase.from("work_orders").select("*").eq("id", params.id).single(),
    supabase.from("work_order_lines").select("*").eq("work_order_id", params.id).order("sort_order"),
    supabase
      .from("projects")
      .select("id, quote_number, revision_letter, address, suburb, job_type, quote_markup, customers(name)")
      .eq("archived", false)
      .order("quote_number", { ascending: false }),
    supabase.from("subcontractors").select("id, name, phone, email").eq("archived", false).order("name"),
    supabase.from("labour_items").select("*").eq("archived", false).order("code"),
    supabase.from("parts").select("id, name, coverage_m2, is_stock_item, supply_charge_per_pack, supply_install_rate_per_m2, installer_rate_per_m2"),
    supabase.from("swms").select("id, swms_number, status, archived").eq("work_order_id", params.id),
    loadWoInspections(supabase, params.id),
    getEffectiveRole(),
  ]);

  if (!workOrder) notFound();

  // Site visits recorded against this job's quote (shown in the job progress strip).
  let siteVisits: any[] = [];
  if ((workOrder as any).project_id) {
    const { data: sv } = await supabase
      .from("site_visits")
      .select("id, visit_number, visit_date, status")
      .eq("project_id", (workOrder as any).project_id)
      .neq("status", "Cancelled")
      .order("visit_date");
    siteVisits = sv ?? [];
  }

  const [bom, packUnits] = await Promise.all([loadBom(supabase), loadPackUnits(supabase)]);

  // Office-only internal notes (migration 0106). Before the migration is run this is just empty.
  const { data: internal } = await supabase
    .from("work_order_internal_notes")
    .select("notes")
    .eq("work_order_id", params.id)
    .maybeSingle();

  return (
    <WorkOrderEditor
      workOrder={workOrder}
      internalNotes={(internal as any)?.notes ?? ""}
      lines={lines ?? []}
      prefillHeader={null}
      projects={(projects ?? []) as any}
      subs={subs ?? []}
      labourItems={labourItems ?? []}
      parts={parts ?? []}
      isAdmin={role === "admin"}
      canInspect={role === "admin" || role === "office"}
      progress={{ swms: (swms ?? []) as any, inspections: (inspections ?? []) as any, siteVisits }}
      bom={bom}
      packUnits={packUnits}
    />
  );
}

// The job's inspections, with the certificate sent date and delivery report (migration 0104) when available.
async function loadWoInspections(supabase: any, woId: string) {
  const base = "id, inspection_number, status, result, parent_inspection_id, archived, inspection_date";
  for (const extra of [", certificate_sent_at, certificate_delivery", ", certificate_sent_at", ""]) {
    const r = await supabase.from("inspections").select(base + extra).eq("work_order_id", woId);
    if (!r.error || !extra) return r;
  }
  return { data: [], error: null };
}
