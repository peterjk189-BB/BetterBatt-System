// Which system emails an office/admin user receives. Stored on profiles.email_prefs.
// null (or a missing key) means "on", so new users get everything until switched off.

export type StaffEmailKey = "quote_accepted" | "swms" | "contractor_invoice" | "site_visit_done" | "sent_copy";

export const STAFF_EMAIL_TYPES: { key: StaffEmailKey; label: string; help: string }[] = [
  { key: "quote_accepted", label: "Quote accepted", help: "When a customer accepts a quote, or staff mark one accepted" },
  { key: "swms", label: "Contractor SWMS started / completed", help: "When a contractor arrives on site and signs off their SWMS" },
  { key: "contractor_invoice", label: "Contractor tax invoices", help: "When a contractor submits a tax invoice for a work order" },
  { key: "site_visit_done", label: "Site visit completed", help: "Only sent when they have no phone/iPad notifications switched on" },
  { key: "sent_copy", label: "Copy of emails they send", help: "Blind copy of quotes, invoices, POs and work orders they email out" },
];

export type StaffEmailPrefs = Partial<Record<StaffEmailKey, boolean>> | null | undefined;

export function wantsEmail(prefs: StaffEmailPrefs, key: StaffEmailKey): boolean {
  return !prefs || prefs[key] !== false;
}
