import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { findUserByEmail, updateUserMarketingEmailPreference } from "@/lib/store";
import { getSessionFromRequest } from "@/lib/session";
import { logAudit, getClientIP } from "@/lib/security";

const schema = z.object({ marketingEmailOptIn: z.boolean() });

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const user = await findUserByEmail(session.email);
  if (!user || user.id !== session.id) return NextResponse.json({ error: "Account could not be verified." }, { status: 403 });
  return NextResponse.json({ success: true, data: { marketingEmailOptIn: user.marketingEmailOptIn ?? false } }, {
    headers: { "Cache-Control": "private, no-store, max-age=0" },
  });
}

export async function PATCH(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Select a valid email marketing preference." }, { status: 400 });
  const user = await updateUserMarketingEmailPreference(session.id, parsed.data.marketingEmailOptIn);
  if (!user) return NextResponse.json({ error: "Account could not be verified." }, { status: 404 });
  await logAudit({
    userId: session.id,
    organizationId: session.organizationId,
    action: "data.update",
    resource: "email_marketing_preference",
    status: "success",
    details: { optedIn: parsed.data.marketingEmailOptIn },
    ipAddress: getClientIP(request),
  });
  return NextResponse.json({ success: true, data: { marketingEmailOptIn: user.marketingEmailOptIn ?? false } });
}
