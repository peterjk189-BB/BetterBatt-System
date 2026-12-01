// Detailed contractor payments summary: every contractor, each with their individual work orders (QW…),
// bank details and subtotal, then a grand total. The emailed pay run summary rolls jobs up per contractor;
// this one lists every job.

export type DetailJob = {
  woNumber: string;
  date: string | null; // completed / work date, YYYY-MM-DD
  customer: string;
  address: string;
  exGst: number;
  /** Pay week (Monday) the job was paid in, when the report spans several. */
  paidWeek?: string | null;
};

export type DetailContractor = {
  name: string;
  company: string;
  abn: string;
  bankName: string;
  bsb: string;
  account: string;
  gstRegistered: boolean;
  jobs: DetailJob[];
};

const money = (n: number) => n.toLocaleString("en-AU", { style: "currency", currency: "AUD" });
const dFull = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
const dShort = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short" });

export async function downloadDetailedPaySummaryPdf(
  contractors: DetailContractor[],
  opts: { kicker: string; title: string; subtitle?: string; filename: string; paid?: boolean; showPaidWeek?: boolean }
) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape" });
  const L = 14;
  const R = 283;
  const BOTTOM = 192;
  const list = contractors.filter((c) => c.jobs.length > 0).sort((a, b) => a.name.localeCompare(b.name));
  const gstOf = (c: DetailContractor, v: number) => (c.gstRegistered ? v * 0.1 : 0);

  // Columns
  const cWo = L + 2;
  const cDate = L + 26;
  const cPaid = L + 56;
  const cCust = opts.showPaidWeek ? L + 80 : L + 56;
  const cAddr = opts.showPaidWeek ? L + 140 : L + 126;
  const cEx = R - 62;
  const cGst = R - 34;
  const cTot = R - 2;
  const addrW = cEx - 26 - cAddr;
  const custW = cAddr - cCust - 4;

  // Header band
  doc.setFillColor(20, 20, 19);
  doc.roundedRect(L, 12, R - L, 24, 2.5, 2.5, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text("Better Batt Insulation", L + 6, 23);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(201, 198, 191);
  doc.text(`Contractor payments — detailed summary${opts.subtitle ? ` · ${opts.subtitle}` : ""}`, L + 6, 29.5);
  doc.setFontSize(7.5);
  doc.text(opts.kicker, R - 6, 19, { align: "right" });
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text(opts.title, R - 6, 27, { align: "right" });

  let y = 46;
  const due = opts.paid ? "paid" : "due";

  const tableHead = () => {
    doc.setFillColor(246, 245, 242);
    doc.roundedRect(L, y - 4.5, R - L, 7, 1.5, 1.5, "F");
    doc.setTextColor(107, 104, 98);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.text("WORK ORDER", cWo, y);
    doc.text("COMPLETED", cDate, y);
    if (opts.showPaidWeek) doc.text("PAID (WEEK OF)", cPaid, y);
    doc.text("CUSTOMER", cCust, y);
    doc.text("SITE ADDRESS", cAddr, y);
    doc.text("EX GST", cEx, y, { align: "right" });
    doc.text("GST", cGst, y, { align: "right" });
    doc.text("TOTAL", cTot, y, { align: "right" });
    y += 6.5;
  };
  const newPage = () => {
    doc.addPage();
    y = 18;
  };

  let gEx = 0;
  let gGst = 0;
  let gJobs = 0;
  for (const c of list) {
    const jobs = [...c.jobs].sort((a, b) => (a.date || "").localeCompare(b.date || "") || a.woNumber.localeCompare(b.woNumber));
    // Keep the contractor heading with at least its first two jobs.
    if (y + 30 > BOTTOM) newPage();

    // Contractor heading
    doc.setFillColor(236, 233, 227);
    doc.roundedRect(L, y - 5, R - L, 11, 1.5, 1.5, "F");
    doc.setTextColor(20, 20, 19);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.text(c.name, L + 3, y + 1.8);
    const nameW = doc.getTextWidth(c.name);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(85, 82, 76);
    const sub = [c.company, c.abn ? `ABN ${c.abn}` : "", c.gstRegistered ? "GST registered" : "Not registered for GST"].filter(Boolean).join(" · ");
    doc.text(sub, L + 3 + nameW + 4, y + 1.8);
    const bank = c.bsb || c.account ? `${c.bankName || ""}  BSB ${c.bsb || "—"}  Acc ${c.account || "—"}` : "No bank details on file";
    doc.setTextColor(c.bsb || c.account ? 20 : 185, c.bsb || c.account ? 20 : 28, c.bsb || c.account ? 19 : 28);
    doc.text(bank.trim(), R - 3, y + 1.8, { align: "right" });
    y += 11;
    tableHead();

    let ex = 0;
    for (const j of jobs) {
      const addrLines: string[] = doc.splitTextToSize(j.address || "—", addrW);
      const custLines: string[] = doc.splitTextToSize(j.customer || "—", custW);
      const h = Math.max(6.5, Math.max(addrLines.length, custLines.length) * 3.8 + 2.7);
      if (y + h > BOTTOM) {
        newPage();
        doc.setTextColor(107, 104, 98);
        doc.setFont("helvetica", "italic");
        doc.setFontSize(8);
        doc.text(`${c.name} (continued)`, L + 2, y);
        y += 6;
        tableHead();
      }
      const jg = gstOf(c, j.exGst);
      doc.setTextColor(20, 20, 19);
      doc.setFontSize(8.5);
      doc.setFont("helvetica", "bold");
      doc.text(j.woNumber, cWo, y);
      doc.setFont("helvetica", "normal");
      doc.text(j.date ? dFull(j.date) : "—", cDate, y);
      if (opts.showPaidWeek) doc.text(j.paidWeek ? dShort(j.paidWeek) : "—", cPaid, y);
      doc.text(custLines, cCust, y);
      doc.text(addrLines, cAddr, y);
      doc.text(money(j.exGst), cEx, y, { align: "right" });
      doc.text(money(jg), cGst, y, { align: "right" });
      doc.setFont("helvetica", "bold");
      doc.text(money(j.exGst + jg), cTot, y, { align: "right" });
      doc.setDrawColor(236, 233, 227);
      doc.line(L, y + h - 4.2, R, y + h - 4.2);
      y += h;
      ex += j.exGst;
    }
    const gst = gstOf(c, ex);
    if (y + 8 > BOTTOM) newPage();
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(20, 20, 19);
    doc.text(`${c.name} · ${jobs.length} job${jobs.length === 1 ? "" : "s"} · total ${due}`, cWo, y);
    doc.text(money(ex), cEx, y, { align: "right" });
    doc.text(money(gst), cGst, y, { align: "right" });
    doc.text(money(ex + gst), cTot, y, { align: "right" });
    y += 10;
    gEx += ex;
    gGst += gst;
    gJobs += jobs.length;
  }

  // Grand total
  if (y + 14 > BOTTOM) newPage();
  doc.setFillColor(20, 20, 19);
  doc.roundedRect(L, y - 5, R - L, 12, 2, 2, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.text(`Total ${due} · ${list.length} contractor${list.length === 1 ? "" : "s"} · ${gJobs} job${gJobs === 1 ? "" : "s"}`, cWo + 1, y + 2.5);
  doc.text(money(gEx), cEx, y + 2.5, { align: "right" });
  doc.text(money(gGst), cGst, y + 2.5, { align: "right" });
  doc.setFontSize(12);
  doc.text(money(gEx + gGst), cTot - 1, y + 2.8, { align: "right" });

  // Footer
  const pages = doc.getNumberOfPages();
  const printed = new Date().toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setDrawColor(236, 233, 227);
    doc.line(L, 198, R, 198);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(107, 104, 98);
    doc.text(`Better Batt Insulation · ${opts.kicker.toLowerCase()} ${opts.title} · printed ${printed}`, L, 202.5);
    doc.text(`Page ${p} of ${pages}`, R, 202.5, { align: "right" });
  }
  doc.save(opts.filename);
}
