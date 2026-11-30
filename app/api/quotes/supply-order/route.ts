import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { unacceptedOptionLineIds } from "@/lib/quoteOptions";
import { quoteLabel } from "@/lib/quoteLabel";
import { logAudit } from "@/lib/audit";

const isDelivery = (name?: string | null) => /delivery/i.test(name || "");

// Supply only quote -> its picking slip.
// Body: { project_id }. Finds (or creates) the quote's hidden supply order (migration 0111) and brings its lines into
// line with the quote: new products are added, unpicked lines follow the quote's quantity, unpicked lines for products
// no longer on the quote are removed. Anything already picked or allocated is left alone.
// Returns { work_order_id } for the picking slip page.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const projectId = typeof body.project_id === "string" ? body.project_id : "";
  if (!projectId) return NextResponse.json({ error: "Missing project_id" }, { status: 400 });

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth?.user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { data: project, error: pErr } = await supabase
    .from("projects")
    .select("id, quote_number, revision_letter, job_type")
    .eq("id", projectId)
    .single();
  if (pErr || !project) return NextResponse.json({ error: pErr?.message || "Quote not found" }, { status: 404 });
  if ((project as any).job_type !== "SUPPLY ONLY") return NextResponse.json({ error: "Only supply only quotes have a picking slip here." }, { status: 400 });

  const [{ data: allLines }, excluded] = await Promise.all([
    supabase.from("project_lines").select("id, part_id, qty_m2, note, parts(name, is_stock_item)").eq("project_id", projectId),
    unacceptedOptionLineIds(supabase),
  ]);
  // Quote products to pick, one entry per product (same product on two lines is added together).
  const want = new Map<string, { qty: number; note: string | null }>();
  for (const l of (allLines ?? []) as any[]) {
    if (excluded.has(l.id) || !l.part_id) continue;
    const part = Array.isArray(l.parts) ? l.parts[0] : l.parts;
    if (isDelivery(part?.name)) continue;
    const cur = want.get(l.part_id);
    want.set(l.part_id, { qty: (cur?.qty || 0) + (Number(l.qty_m2) || 0), note: cur?.note ?? l.note ?? null });
  }

  // Find the supply order, or create it.
  const { data: existing, error: findErr } = await supabase
    .from("work_orders")
    .select("id, archived")
    .eq("project_id", projectId)
    .eq("is_supply_order", true)
    .order("archived")
    .limit(1);
  if (findErr) {
    const msg = /is_supply_order/.test(findErr.message) ? "Run migration 0111 in Supabase first." : findErr.message;
    return NextResponse.json({ error: msg }, { status: 500 });
  }
  let woId: string | undefined = existing?.[0]?.id;
  // The SO number is unique, so an archived picking slip is brought back rather than made again.
  if (woId && (existing?.[0] as any)?.archived) await supabase.from("work_orders").update({ archived: false }).eq("id", woId);
  const label = quoteLabel(project as any);
  if (!woId) {
    const { data: created, error: cErr } = await supabase
      .from("work_orders")
      .insert({
        project_id: projectId,
        contractor_id: null,
        wo_number: `SO${label.replace(/^Q/, "")}`,
        po_value: 0,
        entry_date: null,
        jsa_received: false,
        notes: null,
        is_supply_order: true,
      })
      .select("id")
      .single();
    if (cErr || !created) return NextResponse.json({ error: cErr?.message || "Couldn't create the picking slip." }, { status: 500 });
    woId = created.id as string;
    logAudit(supabase, { eventType: "create", entityType: "work_order", entityId: woId, entityLabel: `SO${label.replace(/^Q/, "")}`, details: `Supply only picking slip for ${label}` });
  }

  // Sync lines with the quote.
  const { data: woLines } = await supabase
    .from("work_order_lines")
    .select("id, part_id, qty, picked, allocated, sort_order")
    .eq("work_order_id", woId);
  const lines = (woLines ?? []) as any[];
  const started = (l: any) => !!l.picked || !!l.allocated;
  let sort = lines.reduce((m, l) => Math.max(m, Number(l.sort_order) || 0), -1) + 1;
  for (const [partId, w] of Array.from(want.entries())) {
    const mine = lines.filter((l) => l.part_id === partId);
    if (mine.length === 0) {
      await supabase.from("work_order_lines").insert({ work_order_id: woId, part_id: partId, qty: w.qty, note: w.note, task_date: null, rate: 0, completed: false, paid: false, sort_order: sort++ });
      continue;
    }
    // Lines already picked/allocated stay as they are; the first untouched line takes up the difference.
    const fixed = mine.filter(started).reduce((s, l) => s + (Number(l.qty) || 0), 0);
    const open = mine.filter((l) => !started(l));
    const rest = Math.max(0, w.qty - fixed);
    if (open.length) {
      if (Number(open[0].qty) !== rest) await supabase.from("work_order_lines").update({ qty: rest }).eq("id", open[0].id);
      for (const extra of open.slice(1)) await supabase.from("work_order_lines").delete().eq("id", extra.id);
    } else if (rest > 0.0001) {
      await supabase.from("work_order_lines").insert({ work_order_id: woId, part_id: partId, qty: rest, note: w.note, task_date: null, rate: 0, completed: false, paid: false, sort_order: sort++ });
    }
  }
  // Products taken off the quote: remove their untouched lines.
  for (const l of lines) {
    if (l.part_id && !want.has(l.part_id) && !started(l)) await supabase.from("work_order_lines").delete().eq("id", l.id);
  }

  return NextResponse.json({ work_order_id: woId });
}
