import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/invoiceServer";
import { countToAllocate } from "@/lib/toAllocate";

export const dynamic = "force-dynamic";

// The red count on Operations > To allocate, refreshed by the sidebar as you move between pages
// (the dashboard layout doesn't reload on every page change). Office and admin only.
export async function GET() {
  const staff = await requireStaff();
  if (!staff) return NextResponse.json({ counts: {} });
  return NextResponse.json({ counts: { "to-allocate": await countToAllocate(staff.supabase) } });
}
