import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { findInvite } from "@/lib/onboarding";

export const runtime = "nodejs";

// Public (token-checked): looks an ABN up on the Australian Business Register so the
// onboarding form can confirm the business name, status and GST registration.
// Needs ABR_GUID (free from abr.business.gov.au/Tools/WebServices). Without it the
// form simply skips the lookup.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const guid = process.env.ABR_GUID;
  if (!guid) return NextResponse.json({ available: false });

  const admin = createAdminClient();
  const { state } = await findInvite(admin, body.token);
  if (state !== "ok") return NextResponse.json({ error: "This link is no longer active" }, { status: 400 });

  const abn = String(body.abn || "").replace(/\D/g, "");
  if (abn.length !== 11) return NextResponse.json({ error: "Enter the 11-digit ABN first" }, { status: 400 });

  try {
    const url = `https://abr.business.gov.au/json/AbnDetails.aspx?abn=${abn}&callback=cb&guid=${encodeURIComponent(guid)}`;
    const res = await fetch(url, { cache: "no-store" });
    const text = await res.text();
    const json = JSON.parse(text.replace(/^\s*cb\(/, "").replace(/\)\s*;?\s*$/, ""));
    if (json.Message) return NextResponse.json({ available: true, found: false, message: json.Message });
    if (!json.Abn) return NextResponse.json({ available: true, found: false, message: "ABN not found" });
    return NextResponse.json({
      available: true,
      found: true,
      entityName: json.EntityName || "",
      entityType: json.EntityTypeName || "",
      status: json.AbnStatus || "",
      gstFrom: json.Gst || null,
      businessNames: Array.isArray(json.BusinessName) ? json.BusinessName.slice(0, 5) : [],
      acn: json.Acn || "",
    });
  } catch (e) {
    console.error("ABN lookup failed", e);
    return NextResponse.json({ available: true, found: false, message: "The ABN lookup isn't responding - you can carry on without it." });
  }
}
