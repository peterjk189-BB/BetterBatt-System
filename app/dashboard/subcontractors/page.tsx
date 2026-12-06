import { createClient } from "@/lib/supabase/server";
import { getEffectiveRole } from "@/lib/currentUser";
import SubcontractorsTable from "./SubcontractorsTable";

export default async function SubcontractorsPage() {
  const supabase = await createClient();
  const [{ data }, { data: photos }, role, { data: workers }, { data: docs }, { data: concerns }] = await Promise.all([
    supabase.from("subcontractors").select("*").order("name"),
    supabase
      .from("attachments")
      .select("subcontractor_id, storage_path, created_at")
      .eq("category", "Profile Photo")
      .not("subcontractor_id", "is", null)
      .order("created_at", { ascending: false }),
    getEffectiveRole(),
    // For the card view's ready-to-book checks.
    supabase.from("subcontractor_workers").select("subcontractor_id, whitecard_number").eq("active", true).eq("archived", false),
    supabase
      .from("attachments")
      .select("subcontractor_id, category")
      .not("subcontractor_id", "is", null)
      .in("category", ["White Card", "Working at Heights", "Workers Comp Certificate", "Insurance Certificate"]),
    // Open performance concerns (migration 0119; empty until it's run).
    supabase.from("subcontractor_reports").select("subcontractor_id, severity").eq("rating", "Negative").eq("status", "Open"),
  ]);
  const concernsBySub: Record<string, { count: number; serious: boolean }> = {};
  for (const c of concerns ?? []) {
    const e = (concernsBySub[c.subcontractor_id] ??= { count: 0, serious: false });
    e.count++;
    if (c.severity === "Serious") e.serious = true;
  }
  const crewBySub: Record<string, { whitecard_number: string | null }[]> = {};
  for (const w of workers ?? []) (crewBySub[w.subcontractor_id] ??= []).push({ whitecard_number: w.whitecard_number });
  const docsBySub: Record<string, string[]> = {};
  for (const d of docs ?? []) if (d.subcontractor_id) (docsBySub[d.subcontractor_id] ??= []).push(d.category);
  // Onboarding applications are admin-only (ID photos + banking details).
  let invites: any[] = [];
  if (role === "admin") {
    const { data: inv } = await supabase
      .from("subcontractor_invites")
      .select("*")
      .in("status", ["Sent", "Submitted"])
      .order("created_at", { ascending: false });
    invites = inv ?? [];
  }
  return <SubcontractorsTable initial={data ?? []} photos={photos ?? []} isAdmin={role === "admin"} invites={invites} crewBySub={crewBySub} docsBySub={docsBySub} concernsBySub={concernsBySub} />;
}
