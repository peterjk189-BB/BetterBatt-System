/**
 * Builder's site supervisor on a quote and its work orders (migration 0124).
 * The quote's contact is the estimator/director who approves the quote; the site supervisor is who the
 * contractor deals with on site. It is copied to the work order when the work order is made from the quote.
 */
export type SiteSupervisor = { site_supervisor_name: string; site_supervisor_phone: string; site_supervisor_email: string };

export function supervisorFrom(row: any): SiteSupervisor {
  return {
    site_supervisor_name: row?.site_supervisor_name || "",
    site_supervisor_phone: row?.site_supervisor_phone || "",
    site_supervisor_email: row?.site_supervisor_email || "",
  };
}

export function hasSupervisor(s: Partial<SiteSupervisor> | null | undefined) {
  return !!(s?.site_supervisor_name?.trim() || s?.site_supervisor_phone?.trim() || s?.site_supervisor_email?.trim());
}

/** Database values (trimmed, blanks as null). */
export function supervisorPatch(s: Partial<SiteSupervisor>) {
  return {
    site_supervisor_name: s.site_supervisor_name?.trim() || null,
    site_supervisor_phone: s.site_supervisor_phone?.trim() || null,
    site_supervisor_email: s.site_supervisor_email?.trim() || null,
  };
}

const key = (s: any) => {
  const p = supervisorPatch(supervisorFrom(s));
  return `${p.site_supervisor_name ?? ""}|${p.site_supervisor_phone ?? ""}|${p.site_supervisor_email ?? ""}`.toLowerCase();
};

export function sameSupervisor(a: any, b: any) {
  return key(a) === key(b);
}

/**
 * When the quote's site supervisor changes, carry the change to this quote's work orders that aren't
 * completed and still show the quote's previous supervisor. A work order whose supervisor was changed on
 * the work order itself is left alone. Best effort: errors (e.g. migration not run) are ignored.
 */
export async function syncSupervisorToWorkOrders(supabase: any, projectId: string, before: Partial<SiteSupervisor>, after: Partial<SiteSupervisor>) {
  if (sameSupervisor(before, after)) return;
  try {
    const { data, error } = await supabase
      .from("work_orders")
      .select("id, completed_date, site_supervisor_name, site_supervisor_phone, site_supervisor_email")
      .eq("project_id", projectId);
    if (error || !data?.length) return;
    const ids = (data as any[]).filter((w) => !w.completed_date && sameSupervisor(w, before)).map((w) => w.id);
    if (ids.length) await supabase.from("work_orders").update(supervisorPatch(after)).in("id", ids);
  } catch {}
}
