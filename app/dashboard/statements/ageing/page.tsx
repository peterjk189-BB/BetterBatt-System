import { createClient } from "@/lib/supabase/server";
import { loadAgeing } from "@/lib/ageingServer";
import { todayAU } from "@/lib/dates";
import AgeingReportView from "./AgeingReportView";

export default async function AgeingPage({ searchParams }: { searchParams: { date?: string } }) {
  const d = searchParams.date;
  const date = d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : todayAU();
  const supabase = await createClient();
  let report;
  let error: string | null = null;
  try {
    report = await loadAgeing(supabase, date);
  } catch (e: any) {
    error = e?.message || "Could not load invoices";
    report = { asOf: date, customers: [], totals: { current: 0, d1_30: 0, d31_60: 0, d61: 0, total: 0 } };
  }
  return <AgeingReportView customers={report.customers} date={date} error={error} />;
}
