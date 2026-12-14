import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/session";
import { findUserByEmail, type Customer } from "@/lib/store";
import { canPerformAction, checkRequestRateLimit, getClientIP, logAudit } from "@/lib/security";
import { isTransactionalEmailConfigured, sendTransactionalEmail } from "@/lib/email-provider";
import { listOrganizationRecords, updateOrganizationRecord } from "@/lib/operations";
import { listBusinessMemoryRecords, updateBusinessMemoryRecord } from "@/lib/business-memory-records";
import { createMarketingUnsubscribeToken, isMarketingUnsubscribeConfigured, marketingEmailMarkup } from "@/lib/marketing-email";

const emailSchema = z.object({
  recipientIds: z.array(z.string().min(1).max(200)).min(1).max(20),
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(5000),
  confirmed: z.literal(true),
});

const consentSchema = z.object({
  recipientId: z.string().min(1).max(200),
  marketingEmailOptIn: z.boolean(),
  consentEvidence: z.string().trim().min(10).max(500).optional(),
}).refine((value) => !value.marketingEmailOptIn || Boolean(value.consentEvidence), {
  message: "Record evidence of explicit consent before opting in.",
  path: ["consentEvidence"],
});

async function getWorkspaceAccess(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const user = await findUserByEmail(session.email);
  if (!user || user.id !== session.id) return { response: NextResponse.json({ error: "Active workspace membership could not be verified." }, { status: 403 }) };
  if (!canPerformAction(session, "all_data_access")) return { response: NextResponse.json({ error: "Only workspace owners and admins can manage marketing emails." }, { status: 403 }) };
  return { session, user };
}

function isValidRecipient(record: { email?: string; marketingEmailOptIn?: boolean; marketingEmailOptOutAt?: string }) {
  return Boolean(record.email && record.marketingEmailOptIn && !record.marketingEmailOptOutAt);
}

export async function GET(request: NextRequest) {
  const access = await getWorkspaceAccess(request);
  if ("response" in access) return access.response;
  const customers = await listOrganizationRecords<Customer>("customers", access.session.organizationId);
  const records = await listBusinessMemoryRecords(access.session.organizationId, 500);
  const recipients = [
    ...customers.filter((customer) => customer.status === "active" && customer.email).map((customer) => ({
      recipientId: `customer:${customer.id}`,
      name: customer.name,
      email: customer.email,
      audience: "customer" as const,
      marketingEmailOptIn: customer.marketingEmailOptIn === true && !customer.marketingEmailOptOutAt,
    })),
    ...records.filter((record) => record.entityType === "lead_delivery" && record.status === "sent" && typeof record.data.email === "string").map((record) => ({
      recipientId: `lead:${record.id}`,
      name: String(record.data.name ?? record.title),
      email: String(record.data.email),
      audience: "lead" as const,
      marketingEmailOptIn: record.data.marketingEmailOptIn === true && !record.data.marketingEmailOptOutAt,
    })),
  ];
  return NextResponse.json({
    success: true,
    data: { recipients, emailDeliveryConfigured: isTransactionalEmailConfigured() && isMarketingUnsubscribeConfigured() },
  }, { headers: { "Cache-Control": "private, no-store, max-age=0" } });
}

export async function PATCH(request: NextRequest) {
  const access = await getWorkspaceAccess(request);
  if ("response" in access) return access.response;
  const parsed = consentSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Record explicit consent before changing marketing eligibility." }, { status: 400 });
  const [kind, id] = parsed.data.recipientId.split(":");
  if (!id || !["customer", "lead"].includes(kind)) return NextResponse.json({ error: "Invalid marketing recipient." }, { status: 400 });
  const now = new Date().toISOString();
  if (kind === "customer") {
    const customers = await listOrganizationRecords<Customer>("customers", access.session.organizationId);
    const customer = customers.find((entry) => entry.id === id);
    if (!customer || !customer.email) return NextResponse.json({ error: "A customer with an email address was not found." }, { status: 404 });
    await updateOrganizationRecord("customers", access.session.organizationId, id, {
      marketingEmailOptIn: parsed.data.marketingEmailOptIn,
      marketingEmailOptInAt: parsed.data.marketingEmailOptIn ? now : customer.marketingEmailOptInAt,
      marketingEmailOptOutAt: parsed.data.marketingEmailOptIn ? undefined : now,
      marketingConsentEvidence: parsed.data.marketingEmailOptIn ? parsed.data.consentEvidence : customer.marketingConsentEvidence,
    }, access.session.id);
  } else {
    const records = await listBusinessMemoryRecords(access.session.organizationId, 500);
    const lead = records.find((record) => record.id === id && record.entityType === "lead_delivery" && record.status === "sent");
    if (!lead || typeof lead.data.email !== "string") return NextResponse.json({ error: "A delivered lead with an email address was not found." }, { status: 404 });
    await updateBusinessMemoryRecord(access.session.organizationId, lead.id, access.session.id, {
      data: {
        ...lead.data,
        marketingEmailOptIn: parsed.data.marketingEmailOptIn,
        marketingEmailOptInAt: parsed.data.marketingEmailOptIn ? now : lead.data.marketingEmailOptInAt,
        marketingEmailOptOutAt: parsed.data.marketingEmailOptIn ? null : now,
        marketingConsentEvidence: parsed.data.marketingEmailOptIn ? parsed.data.consentEvidence : lead.data.marketingConsentEvidence,
      },
    });
  }
  await logAudit({
    userId: access.session.id,
    organizationId: access.session.organizationId,
    action: "data.update",
    resource: "email_marketing_consent",
    resourceId: id,
    status: "success",
    details: { audience: kind, optedIn: parsed.data.marketingEmailOptIn },
    ipAddress: getClientIP(request),
  });
  return NextResponse.json({ success: true, data: { recipientId: parsed.data.recipientId, marketingEmailOptIn: parsed.data.marketingEmailOptIn } });
}

export async function POST(request: NextRequest) {
  const access = await getWorkspaceAccess(request);
  if ("response" in access) return access.response;
  if (!(await checkRequestRateLimit(request, `workspace_marketing_email:${access.session.id}`, 5, 60))) {
    return NextResponse.json({ error: "Too many email campaigns. Try again shortly." }, { status: 429 });
  }
  if (!isTransactionalEmailConfigured() || !isMarketingUnsubscribeConfigured()) return NextResponse.json({ error: "Email delivery and unsubscribe signing must be configured before sending marketing campaigns." }, { status: 503 });
  const parsed = emailSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Confirm a valid email with recipients before sending." }, { status: 400 });
  const customers = await listOrganizationRecords<Customer>("customers", access.session.organizationId);
  const records = await listBusinessMemoryRecords(access.session.organizationId, 500);
  const available = new Map<string, { email: string; name: string; target: { audience: "customer"; organizationId: string; customerId: string } | { audience: "lead"; organizationId: string; leadId: string } }>();
  for (const customer of customers) {
    const email = customer.email;
    if (customer.status === "active" && email && isValidRecipient(customer)) {
      available.set(`customer:${customer.id}`, { email, name: customer.name, target: { audience: "customer", organizationId: access.session.organizationId, customerId: customer.id } });
    }
  }
  for (const lead of records) {
    if (lead.entityType === "lead_delivery" && lead.status === "sent" && isValidRecipient({
      email: typeof lead.data.email === "string" ? lead.data.email : undefined,
      marketingEmailOptIn: lead.data.marketingEmailOptIn === true,
      marketingEmailOptOutAt: typeof lead.data.marketingEmailOptOutAt === "string" ? lead.data.marketingEmailOptOutAt : undefined,
    })) {
      available.set(`lead:${lead.id}`, { email: String(lead.data.email), name: String(lead.data.name ?? lead.title), target: { audience: "lead", organizationId: access.session.organizationId, leadId: lead.id } });
    }
  }
  const selected = parsed.data.recipientIds.map((id) => available.get(id));
  if (selected.some((recipient) => !recipient)) return NextResponse.json({ error: "Every selected contact must belong to this workspace and have current email marketing consent." }, { status: 409 });
  const deduplicated = [...new Map(selected.filter((recipient): recipient is NonNullable<typeof recipient> => Boolean(recipient)).map((recipient) => [recipient.email.toLowerCase(), recipient])).values()];
  const baseUrl = process.env.APP_URL ?? request.nextUrl.origin;
  const results = await Promise.allSettled(deduplicated.map(async (recipient) => {
    const token = createMarketingUnsubscribeToken(recipient.target);
    const unsubscribeUrl = new URL("/api/email/unsubscribe", baseUrl);
    unsubscribeUrl.searchParams.set("token", token);
    const url = unsubscribeUrl.toString();
    return sendTransactionalEmail({
      to: recipient.email,
      subject: parsed.data.subject,
      text: `${parsed.data.body}\n\nYou received this because you opted in to marketing emails from this workspace. Unsubscribe: ${url}`,
      html: marketingEmailMarkup(parsed.data.body, url),
      headers: { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    });
  }));
  const failed = results.filter((result) => result.status === "rejected").length;
  await logAudit({
    userId: access.user.id,
    organizationId: access.session.organizationId,
    action: "data.create",
    resource: "email_marketing_campaign",
    status: failed ? "failure" : "success",
    details: { recipientCount: deduplicated.length, sentCount: deduplicated.length - failed, failedCount: failed, subject: parsed.data.subject },
    ipAddress: getClientIP(request),
  });
  if (failed) console.error("Some workspace marketing emails could not be delivered.", { organizationId: access.session.organizationId, failedCount: failed });
  return NextResponse.json({
    success: failed === 0,
    sent: deduplicated.length - failed,
    failed,
    message: failed ? "Some emails could not be delivered; check the send report before retrying." : "Marketing email sent to opted-in contacts.",
  }, { status: failed ? 207 : 201 });
}
