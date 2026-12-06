import { insuranceStatus } from "@/lib/subInsurance";

export type ComplianceTone = "ok" | "soon" | "bad" | "none";
export type ComplianceCheck = { key: string; label: string; value: string; tone: ComplianceTone };
export type ComplianceState = "ready" | "attention" | "stop" | "inactive";

export type ComplianceSub = {
  active: boolean;
  whitecard_number?: string | null;
  insurance_expiry?: string | null;
  workers_comp_type?: string | null;
  workers_comp_expiry?: string | null;
  tickets?: { type?: string }[] | null;
};

export type ComplianceResult = { state: ComplianceState; banner: string; checks: ComplianceCheck[] };

const monthYear = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-AU", { month: "short", year: "numeric" });
const dayMonthYear = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });

/**
 * Whether a subcontractor can be booked today, from what's on file:
 * - Do not book: public liability or WorkCover / accident cover missing-and-expired, or expired.
 * - Needs attention: something expires within 30 days, or a White Card, working at heights
 *   ticket, WorkCover / accident cover or crew White Card isn't on file.
 * - Ready to book: everything above is on file and current.
 *
 * `docs` is the set of attachment categories held for the subcontractor; `crew` their active installers.
 */
export function subCompliance(sub: ComplianceSub, docs: Set<string>, crew: { whitecard_number: string | null }[]): ComplianceResult {
  const checks: ComplianceCheck[] = [];
  let stop = false;
  let expiring = false;
  let missing = false;

  // White Card (theirs, then their crew's)
  const ownWc = !!(sub.whitecard_number || docs.has("White Card"));
  const crewMissing = crew.filter((c) => !c.whitecard_number).length;
  if (!ownWc) {
    missing = true;
    checks.push({ key: "wc", label: "White Card", value: "Not on file", tone: "bad" });
  } else if (crewMissing) {
    missing = true;
    checks.push({ key: "wc", label: "White Card", value: `${crewMissing} installer${crewMissing === 1 ? "" : "s"} missing`, tone: "soon" });
  } else {
    checks.push({ key: "wc", label: "White Card", value: crew.length ? `✓ All ${crew.length + 1} on file` : "✓ On file", tone: "ok" });
  }

  // Public liability
  const pl = insuranceStatus(sub.insurance_expiry);
  if (pl.tone === "none" || pl.tone === "expired") {
    stop = true;
    checks.push({ key: "pl", label: "Public liability", value: pl.tone === "none" ? "Not on file" : pl.label, tone: "bad" });
  } else if (pl.tone === "soon") {
    expiring = true;
    checks.push({ key: "pl", label: "Public liability", value: `${dayMonthYear(sub.insurance_expiry!)} · ${pl.days}d`, tone: "soon" });
  } else {
    checks.push({ key: "pl", label: "Public liability", value: dayMonthYear(sub.insurance_expiry!), tone: "ok" });
  }

  // WorkCover (employs workers) or personal accident & illness (sole operator)
  const wkLabel = sub.workers_comp_type === "WorkCover" ? "WorkCover" : sub.workers_comp_type ? "PA&I" : "";
  const wk = insuranceStatus(sub.workers_comp_expiry);
  if (wk.tone === "none") {
    missing = true;
    checks.push({ key: "wk", label: "WorkCover / PA&I", value: "Not on file", tone: "bad" });
  } else if (wk.tone === "expired") {
    stop = true;
    checks.push({ key: "wk", label: "WorkCover / PA&I", value: `${wkLabel} ${wk.label.toLowerCase()}`.trim(), tone: "bad" });
  } else if (wk.tone === "soon") {
    expiring = true;
    checks.push({ key: "wk", label: "WorkCover / PA&I", value: `${wkLabel} · ${wk.days}d left`.replace(/^ · /, ""), tone: "soon" });
  } else {
    checks.push({ key: "wk", label: "WorkCover / PA&I", value: `${wkLabel} · ${monthYear(sub.workers_comp_expiry!)}`.replace(/^ · /, ""), tone: "ok" });
  }

  // Working at heights
  const heights = docs.has("Working at Heights") || (sub.tickets ?? []).some((t) => /height/i.test(t?.type || ""));
  if (heights) checks.push({ key: "ht", label: "Working at heights", value: "✓ On file", tone: "ok" });
  else {
    missing = true;
    checks.push({ key: "ht", label: "Working at heights", value: "Not on file", tone: "bad" });
  }

  if (!sub.active) return { state: "inactive", banner: "INACTIVE", checks };
  if (stop) return { state: "stop", banner: "DO NOT BOOK", checks };
  if (expiring) return { state: "attention", banner: "EXPIRING SOON", checks };
  if (missing) return { state: "attention", banner: "NEEDS ATTENTION", checks };
  return { state: "ready", banner: "READY TO BOOK", checks };
}
