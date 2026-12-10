import { quoteLabel } from "@/lib/quoteLabel";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getEmailSender } from "@/lib/emailSender";
import { logAudit } from "@/lib/audit";
import { siteAddress } from "@/lib/siteAddress";
import { sendEmail, siteUrl, brandedEmailHtml, cleanEmailList } from "@/lib/email";
import { docAsAttachment, fmtDate, loadCurrentDoc, PUBLIC_LIABILITY } from "@/lib/companyDocs";
import { daysBetween, todayISO } from "@/lib/crm";

export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not authorized" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const projectId = typeof body.project_id === "string" ? body.project_id : undefined;
  const rawTo = typeof body.to_email === "string" ? body.to_email : "";
  const { good: toList, bad: badList } = cleanEmailList(rawTo);
  const toEmail = toList.join(", ");

  if (!projectId) {
    return NextResponse.json({ error: "Missing project_id" }, { status: 400 });
  }
  if (!rawTo.trim()) {
    return NextResponse.json({ error: "Please enter the customer's email address" }, { status: 400 });
  }
  if (!toList.length || badList.length) {
    return NextResponse.json(
      { error: badList.length ? `This doesn't look like an email address: ${badList.join(", ")}. Check for typos, then try again.` : "That doesn't look like a valid email address. Check it for typos, then try again." },
      { status: 400 }
    );
  }
  if (toList.length > 10) {
    return NextResponse.json({ error: "Please send to 10 addresses or fewer at a time." }, { status: 400 });
  }

  const { data: project } = await supabase
    .from("projects")
    .select("*, customers(name)")
    .eq("id", projectId)
    .single();

  if (!project) {
    return NextResponse.json({ error: "Quote not found" }, { status: 404 });
  }

  const link = `${siteUrl()}/quote/${project.share_token}`;
  // Optional personal note from the office, shown at the top of the email.
  const officeMsg = typeof body.message === "string" ? body.message.trim().slice(0, 2000) : "";
  const escHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const msgHtml = officeMsg
    ? `<div style="margin:0 0 16px;padding:12px 14px;background:#fff7e0;border-left:4px solid #f5b400;border-radius:4px;color:#333;">${escHtml(officeMsg).replace(/\n/g, "<br />")}</div>`
    : ""; 
  const customerName = (project.customers as any)?.name || "";

  // Optional: attach Better Batt's current public liability certificate (ticked by the office in the email box).
  let plAttachment: { filename: string; content: string } | null = null;
  let plDocId: string | null = null;
  if (body.attach_pl) {
    const doc = await loadCurrentDoc(supabase, PUBLIC_LIABILITY);
    if (!doc) return NextResponse.json({ error: "No public liability certificate has been uploaded yet. Add it on the Company Documents page, or untick \"Attach our public liability certificate\"." }, { status: 400 });
    if (doc.expiry_date && daysBetween(todayISO(), doc.expiry_date) < 0) {
      return NextResponse.json({ error: `The public liability certificate on file expired on ${fmtDate(doc.expiry_date)}. Upload the renewed one on the Company Documents page, or untick the attach box.` }, { status: 400 });
    }
    const att = await docAsAttachment(supabase, doc);
    if ("error" in att) return NextResponse.json({ error: att.error }, { status: 400 });
    plAttachment = att;
    plDocId = doc.id;
  }

  const result = await sendEmail({
      kind: "quotes",
    sender: await getEmailSender(supabase, user),
    to: toList,
    subject: `Your quote from Better Batt Insulation (${quoteLabel(project as any)})`,
    html: brandedEmailHtml({
      previewText: `Your quote ${quoteLabel(project as any)} from Better Batt Insulation is ready to view and accept online.`,
      heading: `Your quote is ready`,
      bodyHtml: `${msgHtml}<p style="margin:0 0 14px;">Hi ${customerName || "there"},</p>
        <p style="margin:0;">Thank you for the opportunity to quote. Your quote from Better Batt Insulation is ready. Use the button below to review the details and accept it online. If you have any questions, just reply to this email.</p>${
          plAttachment ? `<p style="margin:14px 0 0;">Our current public liability certificate of currency is attached for your records.</p>` : ""
        }`,
      rows: [
        { label: "Quote number", value: quoteLabel(project as any) },
        ...(siteAddress(project as any) ? [{ label: "Site address", value: siteAddress(project as any) }] : []),
      ],
      buttonText: "View & accept quote",
      buttonUrl: link,
    }),
    ...(plAttachment ? { attachments: [plAttachment] } : {}),
  });

  if (!result.ok) {
    // Show the exact address that was sent, so a typo or odd character is visible.
    const odd = [...toEmail].filter((c) => c.charCodeAt(0) > 126 || c.charCodeAt(0) < 33).map((c) => "U+" + c.charCodeAt(0).toString(16).toUpperCase());
    const detail = /`to`|to field|email address/i.test(result.error) ? ` Address sent: "${toEmail}"${odd.length ? ` (hidden characters: ${odd.join(", ")})` : ""}.` : "";
    return NextResponse.json({ error: result.error + detail }, { status: 400 });
  }

  // Remember who it went to and when (columns exist after migration 0078; ignored if not yet run).
  const emailedAt = new Date().toISOString();
  await supabase.from("projects").update({ emailed_at: emailedAt, emailed_to: toEmail }).eq("id", project.id);

  if (plDocId) {
    const sender = await getEmailSender(supabase, user);
    await supabase.from("company_document_sends").insert({
      document_id: plDocId,
      customer_id: project.customer_id || null,
      project_id: project.id,
      sent_to: toEmail,
      sent_by: sender?.name || user.email || null,
    });
  }

  await logAudit(supabase, {
    eventType: "update",
    entityType: "quote",
    entityId: project.id,
    entityLabel: quoteLabel(project as any),
    details: `Emailed quote link to ${toEmail}${plDocId ? " with public liability certificate" : ""}`,
  });

  return NextResponse.json({ ok: true, emailed_at: emailedAt, emailed_to: toEmail });
}
