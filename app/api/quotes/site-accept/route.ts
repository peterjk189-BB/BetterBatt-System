import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/invoiceServer";
import { createAdminClient } from "@/lib/supabase/admin";
import { quoteLabel } from "@/lib/quoteLabel";
import { logAudit } from "@/lib/audit";
import { notifyQuoteAccepted } from "@/lib/notifyQuoteAccepted";

export const runtime = "nodejs";

/**
 * Office/admin: the builder accepted several units on a site at once (phone, email...).
 * Body: { ids, name, how }. Marks each ticked unit quote Accepted the same way as
 * "Mark as accepted" on a single quote, then sends ONE accepted notification for the lot.
 */
export async function POST(req: Request) {
  const ctx = await requireStaff();
  if (!ctx) return NextResponse.json({ error: "Not authorized" }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const ids: string[] = Array.isArray(body.ids) ? body.ids.filter((x: unknown) => typeof x === "string") : [];
  const who = String(body.name ?? "").trim();
  const how = String(body.how ?? "Phone").trim().toLowerCase();
  if (ids.length === 0) return NextResponse.json({ error: "Tick at least one unit" }, { status: 400 });
  if (!who) return NextResponse.json({ error: "Enter who accepted (the customer's name)" }, { status: 400 });

  const admin = createAdminClient();
  const { data: rows } = await admin.from("projects").select("id, quote_number, revision_letter, outcome, accepted_at").in("id", ids);
  const todo = ((rows ?? []) as any[]).filter((r) => !r.accepted_at && r.outcome !== "Superseded" && r.outcome !== "Accepted" && r.outcome !== "Complete");
  if (todo.length === 0) return NextResponse.json({ error: "Those units are already accepted" }, { status: 400 });

  const now = new Date().toISOString();
  const done: any[] = [];
  for (const r of todo) {
    const { error } = await admin
      .from("projects")
      .update({ accepted_at: now, accepted_name: `${who} (${how}, entered by staff)`, outcome: "Accepted" })
      .eq("id", r.id);
    if (error) continue;
    done.push(r);
    await logAudit(ctx.supabase as any, {
      eventType: "update",
      entityType: "quote",
      entityId: r.id,
      entityLabel: quoteLabel(r),
      details: `Marked accepted manually with other units on the site (${how}) — accepted by ${who}`,
    });
  }
  if (done.length === 0) return NextResponse.json({ error: "Could not mark the units accepted" }, { status: 400 });

  const { data: me } = await ctx.supabase.from("profiles").select("full_name").eq("id", ctx.user.id).single();
  await notifyQuoteAccepted(admin, {
    projectId: done[0].id,
    quoteNumber: done.map((r) => quoteLabel(r)).join(", "),
    by: (me as any)?.full_name || ctx.user.email || "A staff member",
  });

  return NextResponse.json({ ok: true, accepted: done.map((r) => quoteLabel(r)) });
}
