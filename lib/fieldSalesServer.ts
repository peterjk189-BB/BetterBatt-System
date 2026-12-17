import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { todayAU } from "@/lib/dates";
import { mondayOf, type StaffUser } from "@/lib/fieldSales";

/** Sales Drive pages: office and admin users only. Returns the signed-in user, the staff list, and the rep and week being looked at. */
export async function fieldSalesContext(searchParams?: { rep?: string; week?: string }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: me } = await supabase.from("profiles").select("role, full_name").eq("id", user.id).single();
  if (me?.role !== "admin" && me?.role !== "office") redirect("/dashboard");

  const { data: staffRows } = await supabase.from("profiles").select("id, full_name, role").in("role", ["admin", "office"]).order("full_name");
  const staff: StaffUser[] = ((staffRows ?? []) as any[]).map((s) => ({ id: s.id, full_name: s.full_name }));

  const repId = searchParams?.rep && staff.some((s) => s.id === searchParams.rep) ? searchParams.rep : user.id;
  const today = todayAU();
  const week = searchParams?.week && /^\d{4}-\d{2}-\d{2}$/.test(searchParams.week) ? mondayOf(searchParams.week) : mondayOf(today);

  // Is the database set up? (migration 0130)
  const probe = await supabase.from("sales_prospects").select("id").limit(1);
  const ready = !probe.error;

  return { supabase, userId: user.id, role: me?.role as string, isAdmin: me?.role === "admin", staff, repId, today, week, ready, setupError: probe.error?.message ?? null };
}
