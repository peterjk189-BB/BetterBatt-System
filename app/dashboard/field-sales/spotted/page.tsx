import { fieldSalesContext } from "@/lib/fieldSalesServer";
import { SetupNote } from "../Shared";
import Spotted from "./Spotted";

export const dynamic = "force-dynamic";

/** Phone: "Spotted a site". Photo of the builder's sign + location becomes a Target prospect (or a site on an existing one). */
export default async function SpottedPage({ searchParams }: { searchParams: { rep?: string } }) {
  const ctx = await fieldSalesContext(searchParams);
  if (!ctx.ready) return <SetupNote error={ctx.setupError} />;
  const { data: prospects } = await ctx.supabase.from("sales_prospects").select("id, name").eq("archived", false).order("name");
  return <Spotted repId={ctx.repId} userId={ctx.userId} prospects={(prospects ?? []) as any} />;
}
