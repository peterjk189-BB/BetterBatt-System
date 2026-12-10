import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/invoiceServer";
import { getEmailSender } from "@/lib/emailSender";
import { sendEmail, brandedEmailHtml, cleanEmailList } from "@/lib/email";
import { logAudit } from "@/lib/audit";
import { daysBetween, todayISO } from "@/lib/crm";
import { docAsAttachment, fmtCover, fmtDate, loadCurrentDoc, PUBLIC_LIABILITY } from "@/lib/companyDocs";

export const runtime = "nodejs";
export const maxDuration = 60;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Emails Better Batt's current public liability certificate of currency to a customer (usually a builder)
// from jobs@, and logs who it went to on the customer record.
export async function POST(req: Request) {
  const ctx = await requireStaff();
  if (!ctx) return NextResponse.json({ error: "Not authorized" }, { status: 403 });
  const body = await req.json().catch(() => ({}));

  const { good: to, bad } = cleanEmailList(String(body.to || ""));
  if (bad.length) return NextResponse.json({ error: `Not an email address: ${bad.join(", ")}` }, { status: 400 });
  if (!to.length) return NextResponse.json({ error: "Enter an email address" }, { status: 400 });
  if (to.length > 10) return NextResponse.json({ error: "Please send to 10 addresses or fewer at a time." }, { status: 400 });

  const doc = await loadCurrentDoc(ctx.supabase, PUBLIC_LIABILITY);
  if (!doc) return NextResponse.json({ error: "No public liability certificate has been uploaded yet. Add it on the Company Documents page first." }, { status: 400 });
  if (doc.expiry_date && daysBetween(todayISO(), doc.expiry_date) < 0) {
    return NextResponse.json({ error: `The certificate on file expired on ${fmtDate(doc.expiry_date)}. Upload the renewed one on the Company Documents page first.` }, { status: 400 });
  }
  const att = await docAsAttachment(ctx.supabase, doc);
  if ("error" in att) return NextResponse.json({ error: att.error }, { status: 400 });

  const customerId = typeof body.customer_id === "string" && body.customer_id ? body.customer_id : null;
  const { data: customer } = customerId
    ? await ctx.supabase.from("customers").select("id, name, contact_name").eq("id", customerId).single()
    : { data: null };
  const greet = (customer as any)?.contact_name || (customer as any)?.name || "there";
  const note = String(body.note || "").trim().slice(0, 2000);

  const sender = await getEmailSender(ctx.supabase, ctx.user);
  const res = await sendEmail({
    kind: "jobs",
    sender,
    to,
    subject: "Better Batt Insulation – Public liability certificate of currency",
    html: brandedEmailHtml({
      previewText: "Our current public liability certificate of currency is attached.",
      heading: "Public liability certificate of currency",
      bodyHtml: `<p>Hi ${esc(greet)},</p>${note ? `<p>${esc(note).replace(/\n/g, "<br/>")}</p>` : ""}<p>Please find attached Better Batt Insulation's current public liability certificate of currency for your records.</p>`,
      rows: [
        ...(doc.insurer ? [{ label: "Insurer", value: esc(doc.insurer) }] : []),
        ...(doc.policy_number ? [{ label: "Policy number", value: esc(doc.policy_number) }] : []),
        ...(doc.cover_amount != null ? [{ label: "Cover", value: fmtCover(doc.cover_amount) }] : []),
        ...(doc.expiry_date ? [{ label: "Valid until", value: fmtDate(doc.expiry_date) }] : []),
      ],
    }),
    attachments: [att],
  });
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 });

  const sentBy = sender?.name || ctx.user.email || null;
  const { data: logged, error: logErr } = await ctx.supabase
    .from("company_document_sends")
    .insert({ document_id: doc.id, customer_id: customerId, sent_to: to.join(", "), sent_by: sentBy })
    .select()
    .single();

  await logAudit(ctx.supabase, {
    eventType: "update",
    entityType: "Company document",
    entityId: doc.id,
    entityLabel: `${doc.doc_type} certificate`,
    details: `Emailed to ${to.join(", ")}${(customer as any)?.name ? ` (${(customer as any).name})` : ""}`,
  });
  return NextResponse.json({ ok: true, send: logged ?? null, logged: !logErr, to: to.join(", "), sent_by: sentBy });
}
