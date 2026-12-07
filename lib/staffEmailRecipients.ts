import { wantsEmail, type StaffEmailKey } from "@/lib/staffEmailPrefs";

/**
 * Every admin/office user (for app notifications) plus the email addresses that should get
 * this kind of email: staff who haven't switched it off on the Users page, and OWNER_NOTIFY_EMAIL
 * unless that address belongs to a user who has switched it off.
 */
export async function staffEmailRecipients(admin: any, key: StaffEmailKey) {
  const { data } = await admin.from("profiles").select("id, email_prefs").in("role", ["admin", "office"]);
  const staff = (data ?? []) as { id: string; email_prefs: any }[];
  const emails = new Set<string>();
  const optedOut = new Set<string>();
  for (const p of staff) {
    const { data: u } = await admin.auth.admin.getUserById(p.id);
    const e = u?.user?.email?.toLowerCase();
    if (!e) continue;
    if (wantsEmail(p.email_prefs, key)) emails.add(e);
    else optedOut.add(e);
  }
  const owner = process.env.OWNER_NOTIFY_EMAIL?.trim().toLowerCase();
  if (owner && !optedOut.has(owner)) emails.add(owner);
  return { staff, emails };
}
