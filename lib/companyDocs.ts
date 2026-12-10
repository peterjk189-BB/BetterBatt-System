// Company documents: Better Batt's own insurance and business papers (migration 0126).
// Public liability is the one builders ask for, so it has its own "send to a customer" helpers.
import { addDaysISO, daysBetween, todayISO } from "@/lib/crm";

export const PUBLIC_LIABILITY = "Public liability";

/** Document types offered on the page. Free text is stored, so more can be added here later without a migration. */
export const DOC_TYPES = [PUBLIC_LIABILITY, "Workers compensation", "Vehicle insurance", "Contract works", "Licence / registration", "Other"] as const;

export type CompanyDocument = {
  id: string;
  doc_type: string;
  insurer: string | null;
  policy_number: string | null;
  cover_amount: number | null;
  start_date: string | null;
  expiry_date: string | null;
  storage_path: string | null;
  file_name: string | null;
  notes: string | null;
  is_current: boolean;
  created_at: string;
};

export type CompanyDocumentSend = {
  id: string;
  document_id: string | null;
  customer_id: string | null;
  project_id: string | null;
  sent_to: string;
  sent_by: string | null;
  sent_at: string;
};

export const STORAGE_PREFIX = "company-documents";

/** Where the file goes in the attachments bucket. */
export function companyDocPath(docType: string, fileName: string) {
  const slug = docType.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "document";
  const safe = fileName.replace(/[\\/:*?"<>|\r\n\t]+/g, " ").trim() || "file";
  return `${STORAGE_PREFIX}/${slug}/${Date.now()}-${safe}`;
}

export function fmtDate(d: string | null | undefined) {
  return d ? new Date(d + "T00:00:00").toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "—";
}

export function fmtCover(n: number | null | undefined) {
  if (n == null) return "";
  if (n >= 1_000_000 && n % 100_000 === 0) return `$${(n / 1_000_000).toLocaleString("en-AU")} million`;
  return n.toLocaleString("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: 0 });
}

const reminderTitle = (docType: string) => `Renew Better Batt ${docType.toLowerCase()} certificate`;

/**
 * (Re)creates CRM reminders for a company document's expiry: 30 and 7 days before (only dates still ahead),
 * or one catch-up reminder today if both have passed. Earlier open reminders for the same document type are
 * closed first, so a renewal doesn't leave stale ones behind. Assigned to the person who saved it.
 */
export async function setCompanyDocReminders(supabase: any, docType: string, expiry: string | null, userId: string): Promise<string | null> {
  const title = reminderTitle(docType);
  await supabase
    .from("crm_tasks")
    .update({ done: true, done_at: new Date().toISOString(), done_by: userId })
    .like("title", `${title}%`)
    .eq("done", false);
  if (!expiry) return null;
  const today = todayISO();
  const mk = (due: string, label: string) => ({
    title: `${title} (${label})`,
    kind: "Call",
    due_date: due,
    assigned_to: userId,
    created_by: userId,
    note: `Better Batt's ${docType.toLowerCase()} certificate expires ${expiry}. Ask the broker for the renewed certificate of currency and upload it on the Company Documents page.`,
  });
  const rows: ReturnType<typeof mk>[] = [];
  const d30 = addDaysISO(expiry, -30);
  const d7 = addDaysISO(expiry, -7);
  if (d30 >= today) rows.push(mk(d30, "expires in 30 days"));
  if (d7 >= today) rows.push(mk(d7, "expires in 7 days"));
  if (rows.length === 0) {
    const days = daysBetween(today, expiry);
    rows.push(mk(today, days < 0 ? `expired ${-days} day${days === -1 ? "" : "s"} ago` : days === 0 ? "expires today" : `expires in ${days} day${days === 1 ? "" : "s"}`));
  }
  const { error } = await supabase.from("crm_tasks").insert(rows);
  return error ? error.message : null;
}

/** The current certificate of a type (newest current one with a file), or null. */
export async function loadCurrentDoc(supabase: any, docType = PUBLIC_LIABILITY): Promise<CompanyDocument | null> {
  const { data } = await supabase
    .from("company_documents")
    .select("*")
    .eq("doc_type", docType)
    .eq("is_current", true)
    .not("storage_path", "is", null)
    .order("created_at", { ascending: false })
    .limit(1);
  return ((data ?? [])[0] as CompanyDocument) || null;
}

/** Downloads a company document from storage as a base64 email attachment. */
export async function docAsAttachment(supabase: any, doc: CompanyDocument): Promise<{ filename: string; content: string } | { error: string }> {
  if (!doc.storage_path) return { error: "There's no file uploaded for this certificate." };
  const { data, error } = await supabase.storage.from("attachments").download(doc.storage_path);
  if (error || !data) return { error: `Couldn't open the certificate file (${error?.message || "not found"}).` };
  const buf = Buffer.from(await data.arrayBuffer());
  if (buf.length > 15_000_000) return { error: "The certificate file is too big to email (over 15MB)." };
  const ext = (doc.file_name || doc.storage_path).match(/\.[a-z0-9]{2,5}$/i)?.[0] || ".pdf";
  const exp = doc.expiry_date ? ` to ${doc.expiry_date.split("-").reverse().join("-")}` : "";
  return { filename: `Better Batt Insulation - ${doc.doc_type} Certificate of Currency${exp}${ext}`, content: buf.toString("base64") };
}
