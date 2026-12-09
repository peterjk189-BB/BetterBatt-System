import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/invoiceServer";
import { createAdminClient } from "@/lib/supabase/admin";
import { quoteLabel } from "@/lib/quoteLabel";
import { logAudit } from "@/lib/audit";

export const runtime = "nodejs";

// Fields that belong to the original quote and must not be copied to a new unit's quote.
// quote_number is left out so the new quote gets the next number from the sequence.
const STRIP = [
  "id", "quote_number", "share_token", "created_at", "updated_at", "emailed_at", "emailed_to", "accepted_at", "accepted_name",
  "accepted_ip", "first_viewed_at", "last_viewed_at", "view_count", "revision_of", "revision_letter", "outcome", "option_accepted",
  "archived", "lost_reason", "lost_note", "site_group", "copied_from", "lot_no", "address", "customer_po",
];

const MAX_UNITS = 40;

/**
 * Office/admin: copy a quote for other units on the same site (multi-unit / townhouse jobs).
 * Body: { id, units: [{ lot_no, address }] }. Each unit becomes a new Open quote with its own number,
 * the same customer, products, m2, options and prices, linked to the original by site_group.
 */
export async function POST(req: Request) {
  const ctx = await requireStaff();
  if (!ctx) return NextResponse.json({ error: "Not authorized" }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const id = typeof body.id === "string" ? body.id : "";
  const units: { lot_no: string; address: string }[] = Array.isArray(body.units)
    ? body.units.map((u: any) => ({ lot_no: String(u?.lot_no ?? "").trim(), address: String(u?.address ?? "").trim() }))
    : [];
  if (!id) return NextResponse.json({ error: "Missing quote" }, { status: 400 });
  if (units.length === 0) return NextResponse.json({ error: "Add at least one unit" }, { status: 400 });
  if (units.length > MAX_UNITS) return NextResponse.json({ error: `At most ${MAX_UNITS} units at a time` }, { status: 400 });

  const admin = createAdminClient();
  const { data: src } = await admin.from("projects").select("*").eq("id", id).single();
  if (!src) return NextResponse.json({ error: "Quote not found" }, { status: 404 });
  if (!("site_group" in src)) return NextResponse.json({ error: "Run migration 0115 in Supabase first." }, { status: 400 });

  const { data: lines } = await admin.from("project_lines").select("*").eq("project_id", src.id).order("sort_order");

  // The site is named after the first quote: join the original to it if it isn't in a site yet.
  const group = src.site_group || src.id;
  if (!src.site_group) await admin.from("projects").update({ site_group: group }).eq("id", src.id);

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" });
  const created: { id: string; label: string }[] = [];
  for (const u of units) {
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(src as Record<string, unknown>)) if (!STRIP.includes(k)) copy[k] = v;
    copy.lot_no = u.lot_no || null;
    copy.address = u.address || src.address || null;
    copy.outcome = "Open";
    copy.archived = false;
    copy.entry_date = today;
    copy.site_group = group;
    copy.copied_from = src.id;
    if ("option_accepted" in src) copy.option_accepted = [];

    const { data: row, error } = await admin.from("projects").insert(copy).select("id, quote_number, revision_letter").single();
    if (error || !row) {
      return NextResponse.json(
        { error: `Could not create the quote${created.length ? ` (made ${created.map((c) => c.label).join(", ")} before this)` : ""}: ${error?.message || "unknown error"}`, created },
        { status: 400 }
      );
    }

    // Lines keep any frozen prices (price_snapshot), so each unit is priced the same as the original.
    if ((lines ?? []).length > 0) {
      const rows = (lines as any[]).map(({ id: _id, project_id: _p, ...rest }) => ({ ...rest, project_id: row.id }));
      const { error: le } = await admin.from("project_lines").insert(rows);
      if (le) {
        await admin.from("projects").delete().eq("id", row.id);
        return NextResponse.json({ error: `Could not copy the quote lines: ${le.message}`, created }, { status: 400 });
      }
    }
    const label = quoteLabel(row as any);
    created.push({ id: row.id, label });
    await logAudit(ctx.supabase as any, {
      eventType: "create",
      entityType: "quote",
      entityId: row.id,
      entityLabel: label,
      details: `Copied from ${quoteLabel(src as any)} for another unit${u.lot_no ? ` (lot ${u.lot_no})` : ""}${u.address ? ` — ${u.address}` : ""}`,
    });
  }

  return NextResponse.json({ ok: true, created });
}
