import { brandedEmailHtml, sendEmail } from "@/lib/email";
import { pushConfigured, sendPushToUser } from "@/lib/push";
import { staffEmailRecipients } from "@/lib/staffEmailRecipients";
import type { StaffEmailKey } from "@/lib/staffEmailPrefs";

/**
 * Emails + app-notifies every admin and office user. Best-effort: never throws.
 * Used for office alerts (quote accepted, SWMS started/completed, ...).
 */
export async function notifyStaff(
  admin: any,
  m: {
    /** Which email setting on the Users page controls this email. */
    emailPref: StaffEmailKey;
    subject: string;
    heading: string;
    previewText?: string;
    bodyHtml: string;
    buttonText: string;
    url: string; // absolute link for the email button
    path: string; // in-app path for the push notification
    pushTitle: string;
    pushBody: string;
    tag: string;
  }
) {
  try {
    const { staff, emails } = await staffEmailRecipients(admin, m.emailPref);
    await Promise.all(
      Array.from(emails).map((to) =>
        sendEmail({
          to,
          subject: m.subject,
          html: brandedEmailHtml({
            previewText: m.previewText,
            heading: m.heading,
            bodyHtml: m.bodyHtml,
            buttonText: m.buttonText,
            buttonUrl: m.url,
          }),
        })
      )
    );
    if (pushConfigured()) {
      await Promise.all(
        ((staff ?? []) as { id: string }[]).map((p) =>
          sendPushToUser(admin, p.id, { title: m.pushTitle, body: m.pushBody, url: m.path, tag: m.tag })
        )
      );
    }
  } catch {
    /* best-effort */
  }
}
