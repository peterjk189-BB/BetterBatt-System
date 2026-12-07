import { brandedEmailHtml, sendEmail, siteUrl } from "@/lib/email";
import { pushConfigured, sendPushToUser } from "@/lib/push";
import { recordAlert } from "@/lib/alerts";
import { staffEmailRecipients } from "@/lib/staffEmailRecipients";

function esc(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Tells every admin and office user (email + app notification) that a quote was accepted.
 * Best-effort: never throws, so it can't block the acceptance itself.
 */
export async function notifyQuoteAccepted(
  admin: any,
  q: { projectId: string; quoteNumber: string; by: string; options?: string[] }
) {
  try {
    const { staff, emails } = await staffEmailRecipients(admin, "quote_accepted");

    const [{ data: proj }] = await Promise.all([
      admin.from("projects").select("address, suburb, customers(name)").eq("id", q.projectId).single(),
    ]);
    const customer = (proj as any)?.customers?.name || "";
    const site = [(proj as any)?.address, (proj as any)?.suburb].filter(Boolean).join(", ");
    const opts = q.options?.length ? ` with option${q.options.length > 1 ? "s" : ""} ${q.options.join(", ")}` : "";
    const link = `${siteUrl()}/dashboard/quotes/${q.projectId}`;
    const summary = [customer, site].filter(Boolean).join(" · ");

    // Also save it in the Alerts inbox (the pop-up/push alone leaves no record there).
    await recordAlert(admin, {
      kind: "quote_accepted",
      title: `Quote ${q.quoteNumber} accepted${customer ? " — " + customer : ""}`,
      body: [`${q.by} accepted it${opts}`, site].filter(Boolean).join(" · "),
      path: `/dashboard/quotes/${q.projectId}`,
      dedupeKey: `quote-accepted:${q.projectId}:${(q.options ?? []).join("")}`,
    });

    await Promise.all(
      Array.from(emails).map((to) =>
        sendEmail({
          to,
          subject: `Quote ${q.quoteNumber} accepted${customer ? " — " + customer : ""}`,
          html: brandedEmailHtml({
            previewText: `${q.by} accepted ${q.quoteNumber}`,
            heading: `${q.quoteNumber} accepted`,
            bodyHtml: `<p style="margin:0 0 8px;">${esc(q.by)} accepted this quote${esc(opts)}.</p>${summary ? `<p style="margin:0;">${esc(summary)}</p>` : ""}`,
            buttonText: "Open quote",
            buttonUrl: link,
          }),
        })
      )
    );

    if (pushConfigured()) {
      await Promise.all(
        ((staff ?? []) as { id: string }[]).map((p) =>
          sendPushToUser(admin, p.id, {
            title: `Quote ${q.quoteNumber} accepted`,
            body: `${summary || q.by}${opts}`,
            url: `/dashboard/quotes/${q.projectId}`,
            tag: `quote-accepted-${q.projectId}`,
          })
        )
      );
    }
  } catch {
    /* best-effort */
  }
}
