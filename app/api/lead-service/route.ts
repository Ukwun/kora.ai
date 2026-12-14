import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createBusinessMemoryRecord, listBusinessMemoryRecords } from "@/lib/business-memory-records";
import { getSessionFromRequest } from "@/lib/session";
import { canPerformAction } from "@/lib/security";
import { leadPackageIds, leadPackages } from "@/lib/lead-service-packages";

const schema = z.object({
  package: z.enum(leadPackageIds),
  country: z.string().trim().min(2).max(80),
  region: z.string().trim().max(100).optional(),
  jobTitles: z.array(z.string().trim().min(2).max(80)).min(1).max(10),
  industries: z.array(z.string().trim().min(2).max(80)).max(10).default([]),
  companySize: z.enum(["any", "1-10", "11-50", "51-200", "201+"]),
  ageMin: z.coerce.number().int().min(18).max(100).optional(),
  ageMax: z.coerce.number().int().min(18).max(100).optional(),
  interests: z.array(z.string().trim().min(2).max(80)).max(10).default([]),
  acceptsReviewTerms: z.literal(true),
}).refine((value) => !value.ageMin || !value.ageMax || value.ageMin <= value.ageMax, {
  message: "The minimum age must not exceed the maximum age.",
  path: ["ageMax"],
}).refine((value) => {
  const disallowed = /\b(race|ethnicity|religion|religious|political|politics|health|medical|disability|sexual orientation)\b/i;
  return [...value.jobTitles, ...value.industries, ...value.interests].every((item) => !disallowed.test(item));
}, {
  message: "Targeting based on sensitive personal traits is not supported.",
});

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Please sign in to view lead-service requests." }, { status: 401 });
  const records = await listBusinessMemoryRecords(session.organizationId, 500);
  const canViewTeam = canPerformAction(session, "view_team_data") || canPerformAction(session, "all_data_access");
  const visibleRequests = records.filter((record) => record.entityType === "lead_request" && (canViewTeam || record.createdBy === session.id));
  const visibleRequestIds = new Set(visibleRequests.map((record) => record.id));
  const visibleOrders = records.filter((record) =>
    record.entityType === "lead_order"
    && (canViewTeam || record.createdBy === session.id)
    && visibleRequestIds.has(String(record.data.leadRequestId)),
  );
  const visibleOrderIds = new Set(visibleOrders.map((record) => record.id));
  const deliveries = records
    .filter((record) => record.entityType === "lead_delivery" && record.status === "sent" && visibleOrderIds.has(String(record.data.orderId)))
    .map((record) => ({
      id: record.id,
      title: record.title,
      status: record.status,
      data: {
        name: record.data.name,
        company: record.data.company,
        jobTitle: record.data.jobTitle,
        email: record.data.email,
        phone: record.data.phone,
        country: record.data.country,
        region: record.data.region,
        industry: record.data.industry,
        verifiedAt: record.data.verifiedAt,
        orderId: record.data.orderId,
      },
      createdAt: record.createdAt,
    }));
  return NextResponse.json({
    success: true,
    data: visibleRequests,
    orders: visibleOrders.map((record) => ({
      id: record.id,
      title: record.title,
      status: record.status,
      data: {
        package: record.data.package,
        packageLabel: record.data.packageLabel,
        requestedVolume: record.data.requestedVolume,
        priceNGN: record.data.priceNGN,
        paymentStatus: record.data.paymentStatus,
        leadRequestId: record.data.leadRequestId,
        fulfillmentStatus: record.data.fulfillmentStatus,
      },
      createdAt: record.createdAt,
    })),
    deliveries,
  });
}

export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Please sign in before requesting a lead-service review." }, { status: 401 });
  if (!canPerformAction(session, "all_data_access")) {
    return NextResponse.json({ error: "Only a workspace owner or admin can request a lead-service review." }, { status: 403 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Review the audience details and confirm the service terms before submitting." }, { status: 400 });

  const { package: packageId, acceptsReviewTerms, ...targeting } = parsed.data;
  const selectedPackage = leadPackages[packageId];
  const record = await createBusinessMemoryRecord({
    organizationId: session.organizationId,
    createdBy: session.id,
    entityType: "lead_request",
    title: `${selectedPackage.label} package review`,
    summary: `Request received for ${selectedPackage.prospects} verified prospects in a ${targeting.country}${targeting.region ? `, ${targeting.region}` : ""} audience. Availability and the approved brief must be confirmed before checkout.`,
    data: {
      package: packageId,
      packageLabel: selectedPackage.label,
      requestedVolume: selectedPackage.prospects,
      priceNGN: selectedPackage.priceNGN,
      currency: "NGN",
      includedFeatures: selectedPackage.includes,
      campaign: selectedPackage.campaign ?? null,
      advertisingSpendIncluded: false,
      targeting,
      orderType: "monthly_manual_verified_lead_package",
      billingCadence: "monthly_manual",
      autoRenew: false,
      packageLeadAllowance: "total_per_order",
      fulfillmentStatus: "availability_review_required",
      paymentStatus: "not_started",
      fulfillmentWindowStartsWhen: "Payment is confirmed and the complete targeting brief is approved.",
      validLeadCriteria: "Each delivered prospect matches the approved brief and includes a verified professional contact route and internal source evidence.",
      replacementPolicy: "A duplicate, unreachable contact, or material brief mismatch may be replaced under the package's regional policy.",
      customQuoteRequiredForComplexTargeting: true,
      termsAcceptedAt: acceptsReviewTerms ? new Date().toISOString() : undefined,
    },
    status: "review_pending",
    source: "user_confirmed",
    verificationStatus: "user_confirmed",
    tags: ["lead-service", "package-review", packageId],
  });
  return NextResponse.json({ success: true, data: record }, { status: 201 });
}
