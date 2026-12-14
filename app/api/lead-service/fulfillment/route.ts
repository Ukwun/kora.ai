import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/session";
import { canPerformAction } from "@/lib/security";
import { listBusinessMemoryRecords, updateBusinessMemoryRecord } from "@/lib/business-memory-records";
import { notifyOrganization } from "@/lib/notifications";
import { createVerifiedLeadDelivery, leadDeliverySchema } from "@/lib/lead-fulfillment";

const createSchema = z.object({
  orderId: z.string().min(1),
  lead: leadDeliverySchema,
});

const updateSchema = z.object({
  id: z.string().min(1),
  deliveryStatus: z.enum(["sent", "rejected", "replaced"]).optional(),
  reviewDecision: z.enum(["approve_brief", "custom_quote", "unavailable"]).optional(),
  note: z.string().trim().max(500).optional(),
}).refine((value) => Boolean(value.deliveryStatus) !== Boolean(value.reviewDecision), {
  message: "Choose exactly one lead-delivery update or package-review decision.",
}).refine((value) => value.reviewDecision !== "custom_quote" || Boolean(value.note?.trim()), {
  message: "A custom-quote review needs a note for the customer.",
});

function canFulfill(session: { email: string; role: string; id: string; organizationId: string }) {
  const configuredAdmin = process.env.LEAD_ADMIN_EMAIL?.trim().toLowerCase();
  return canPerformAction(session, "all_data_access") && (!configuredAdmin || session.email.toLowerCase() === configuredAdmin);
}

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canFulfill(session)) return NextResponse.json({ error: "Only the configured lead fulfillment administrator can view this queue." }, { status: 403 });
  const records = await listBusinessMemoryRecords(session.organizationId, 500);
  return NextResponse.json({ success: true, data: records.filter((record) => ["lead_request", "lead_order", "lead_subscription", "lead_delivery"].includes(record.entityType)) });
}

export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canFulfill(session)) return NextResponse.json({ error: "Only the configured lead fulfillment administrator can add leads." }, { status: 403 });
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Every lead must include current contact verification, source evidence, explicit consent evidence, and a working opt-out method." }, { status: 400 });
  try {
    const result = await createVerifiedLeadDelivery({
      organizationId: session.organizationId,
      orderId: parsed.data.orderId,
      actorUserId: session.id,
      actorEmail: session.email,
      lead: parsed.data.lead,
      verificationMethod: "manual_review",
    });
    return NextResponse.json({ success: true, data: result }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The lead could not be added.";
    const status = /paid lead package|targeting brief|package configuration|package limit|already included|does not match|compliance review|replacement/i.test(message) ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

export async function PATCH(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canFulfill(session)) return NextResponse.json({ error: "Only the configured lead fulfillment administrator can update delivery." }, { status: 403 });
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid lead delivery update." }, { status: 400 });
  const records = await listBusinessMemoryRecords(session.organizationId, 500);
  if (parsed.data.reviewDecision) {
    const current = records.find((record) => record.id === parsed.data.id && record.entityType === "lead_request");
    if (!current) return NextResponse.json({ error: "Package review request not found." }, { status: 404 });
    if (current.data.fulfillmentStatus !== "availability_review_required") {
      return NextResponse.json({ error: "This package review has already been actioned." }, { status: 409 });
    }
    const reviewedAt = new Date().toISOString();
    const reviewDetails = parsed.data.reviewDecision === "approve_brief"
      ? { fulfillmentStatus: "brief_approved", availabilityStatus: "confirmed", availabilityConfirmedAt: reviewedAt, targetingBriefApprovedAt: reviewedAt }
      : parsed.data.reviewDecision === "custom_quote"
        ? { fulfillmentStatus: "custom_quote_required", availabilityStatus: "custom_quote_required", customQuoteRequired: true }
        : { fulfillmentStatus: "unavailable", availabilityStatus: "unavailable" };
    const updated = await updateBusinessMemoryRecord(session.organizationId, current.id, session.id, {
      status: parsed.data.reviewDecision === "unavailable" ? "unavailable" : "reviewed",
      data: { ...current.data, ...reviewDetails, reviewNote: parsed.data.note, reviewedAt, reviewedBy: session.email },
    });
    const statusMessage = parsed.data.reviewDecision === "approve_brief"
      ? "Your targeting brief and package availability were approved. You can now securely pay the listed package price."
      : parsed.data.reviewDecision === "custom_quote"
        ? "Your targeting request needs a custom quote. No payment or fulfilment has started."
        : "Your requested package is not currently available. No payment or fulfilment has started.";
    await notifyOrganization({
      organizationId: session.organizationId,
      actorUserId: session.id,
      userIds: [current.createdBy],
      event: "leadUpdate",
      title: "Lead package review updated",
      body: statusMessage,
      data: { requestId: current.id, fulfillmentStatus: reviewDetails.fulfillmentStatus },
    });
    return NextResponse.json({ success: true, data: updated });
  }
  if (!parsed.data.deliveryStatus) return NextResponse.json({ error: "A delivery status is required." }, { status: 400 });
  const current = records.find((record) => record.id === parsed.data.id && record.entityType === "lead_delivery");
  if (!current) return NextResponse.json({ error: "Lead delivery record not found." }, { status: 404 });
  const allowedTransitions: Record<string, string[]> = {
    queued: ["sent", "rejected"],
    sent: ["replaced"],
  };
  if (!allowedTransitions[current.status]?.includes(parsed.data.deliveryStatus)) {
    return NextResponse.json({ error: "This lead cannot be moved to the selected delivery status." }, { status: 409 });
  }
  const requestRecord = records.find((record) => record.id === current.data.leadRequestId && record.entityType === "lead_request");
  if (!requestRecord) return NextResponse.json({ error: "The lead's customer package could not be found." }, { status: 409 });
  const updated = await updateBusinessMemoryRecord(session.organizationId, current.id, session.id, { status: parsed.data.deliveryStatus, data: { ...current.data, deliveryStatus: parsed.data.deliveryStatus, adminNote: parsed.data.note, updatedAt: new Date().toISOString() } });
  const isDelivered = parsed.data.deliveryStatus === "sent";
  await notifyOrganization({
    organizationId: session.organizationId,
    actorUserId: session.id,
    userIds: [requestRecord.createdBy],
    event: "leadUpdate",
    title: isDelivered ? "A verified lead was delivered" : parsed.data.deliveryStatus === "replaced" ? "A lead needs a replacement" : "A lead did not pass final review",
    body: isDelivered
      ? "A verified prospect is now available in your lead-service orders."
      : parsed.data.deliveryStatus === "replaced"
        ? "A delivered prospect was marked for replacement under the package policy."
        : "A prospect did not pass final review and was not delivered.",
    data: { orderId: current.data.orderId, leadId: current.id, deliveryStatus: parsed.data.deliveryStatus },
  });
  return NextResponse.json({ success: true, data: updated });
}
