import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/session";
import { createCustomer, listOrganizationRecords } from "@/lib/operations";
import type { Customer } from "@/lib/store";
import { canPerformAction } from "@/lib/security";
import { recordUserAction } from "@/lib/business-memory";
import { notifyOrganization } from "@/lib/notifications";

const schema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().optional().or(z.literal("")),
  phone: z.string().trim().max(40).optional(),
  notes: z.string().trim().max(1000).optional(),
  marketingEmailOptIn: z.boolean().default(false),
  marketingConsentEvidence: z.string().trim().min(10).max(500).optional(),
}).refine((value) => !value.marketingEmailOptIn || (Boolean(value.email) && Boolean(value.marketingConsentEvidence)), {
  message: "A customer email and evidence of explicit marketing consent are required to opt them in.",
  path: ["marketingConsentEvidence"],
});

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canPerformAction(session, "view_own_data") && !canPerformAction(session, "view_team_data")) return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
  const customers = await listOrganizationRecords<Customer>("customers", session.organizationId);
  const teamAccess = canPerformAction(session, "view_team_data") || canPerformAction(session, "all_data_access");
  return NextResponse.json({ success: true, data: teamAccess ? customers : customers.filter((customer) => customer.createdBy === session.id) });
}

export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canPerformAction(session, "view_team_data") && !canPerformAction(session, "all_data_access")) return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid customer name and email." }, { status: 400 });
  const now = new Date().toISOString();
  const customer = await createCustomer({
    ...parsed.data,
    email: parsed.data.email || undefined,
    marketingEmailOptInAt: parsed.data.marketingEmailOptIn ? now : undefined,
    marketingEmailOptOutAt: undefined,
    status: "active",
    organizationId: session.organizationId,
    createdBy: session.id,
  });
  await recordUserAction(session.organizationId, session.id, "customer_added", { customerId: customer.id });
  await notifyOrganization({ organizationId: session.organizationId, actorUserId: session.id, event: "customerCreated", title: "New customer added", body: `${customer.name} was added to your workspace.`, data: { customerId: customer.id } });
  return NextResponse.json({ success: true, data: customer }, { status: 201 });
}
