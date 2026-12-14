import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createBusinessMemoryRecord, listBusinessMemoryRecords, updateBusinessMemoryRecord } from "@/lib/business-memory-records";
import { getSessionFromRequest } from "@/lib/session";
import { canPerformAction } from "@/lib/security";
import { findUserByEmail } from "@/lib/store";
import { leadPackages, type LeadPackageId } from "@/lib/lead-service-packages";
import { initializePaystackTransaction } from "@/lib/paystack";
import { publishWorkspaceRefresh } from "@/lib/realtime";

const checkoutSchema = z.object({ requestId: z.string().min(1) });

function isPaystackCheckoutUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "checkout.paystack.com" || url.hostname.endsWith(".paystack.com"));
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Sign in before paying for a lead package." }, { status: 401 });
  if (!canPerformAction(session, "all_data_access")) {
    return NextResponse.json({ error: "Only a workspace owner or admin can purchase a lead package." }, { status: 403 });
  }
  if (!process.env.PAYSTACK_PUBLIC_KEY || !process.env.PAYSTACK_SECRET_KEY) {
    return NextResponse.json({ error: "Paystack checkout is not configured for this deployment." }, { status: 503 });
  }

  const parsed = checkoutSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Select a valid approved package before checkout." }, { status: 400 });

  const records = await listBusinessMemoryRecords(session.organizationId, 500);
  const leadRequest = records.find((record) =>
    record.id === parsed.data.requestId
    && record.entityType === "lead_request"
    && record.data.fulfillmentStatus === "brief_approved",
  );
  if (!leadRequest) return NextResponse.json({ error: "This package has not been approved for checkout." }, { status: 409 });

  const existingOrder = records.find((record) =>
    record.entityType === "lead_order"
    && record.data.leadRequestId === leadRequest.id
    && record.status !== "failed",
  );
  if (existingOrder?.status === "paid") {
    return NextResponse.json({ error: "This package has already been paid." }, { status: 409 });
  }
  if (typeof existingOrder?.data.authorizationUrl === "string" && existingOrder.data.paymentStatus === "pending") {
    return NextResponse.json({ success: true, authorizationUrl: existingOrder.data.authorizationUrl });
  }
  if (existingOrder && existingOrder.status !== "failed") {
    return NextResponse.json({ error: "Checkout is already being prepared. Refresh this page shortly before trying again." }, { status: 409 });
  }

  const packageId = leadRequest.data.package as LeadPackageId;
  const selectedPackage = leadPackages[packageId];
  if (!selectedPackage || Number(leadRequest.data.priceNGN) !== selectedPackage.priceNGN) {
    return NextResponse.json({ error: "The package price could not be verified. Contact support." }, { status: 409 });
  }

  const user = await findUserByEmail(session.email);
  if (!user || user.id !== session.id) return NextResponse.json({ error: "Your account could not be verified." }, { status: 401 });

  const order = await createBusinessMemoryRecord({
    organizationId: session.organizationId,
    createdBy: session.id,
    entityType: "lead_order",
    title: `${selectedPackage.label} lead package`,
    summary: `Payment is pending for ${selectedPackage.prospects} verified prospects.`,
    data: {
      leadRequestId: leadRequest.id,
      package: packageId,
      packageLabel: selectedPackage.label,
      requestedVolume: selectedPackage.prospects,
      priceNGN: selectedPackage.priceNGN,
      amountKobo: selectedPackage.priceNGN * 100,
      currency: "NGN",
      paymentProvider: "paystack",
      paymentStatus: "initializing",
      fulfillmentStatus: "awaiting_payment",
    },
    status: "payment_pending",
    source: "user_confirmed",
    verificationStatus: "user_confirmed",
    tags: ["lead-service", "lead-order", packageId],
  });

  try {
    const reference = `kora_${randomUUID().replace(/-/g, "")}`;
    const callbackUrl = new URL("/api/lead-service/checkout/verify", process.env.APP_URL ?? request.nextUrl.origin).toString();
    const transaction = await initializePaystackTransaction({
      email: user.email,
      amountKobo: selectedPackage.priceNGN * 100,
      reference,
      callbackUrl,
      metadata: {
        organizationId: session.organizationId,
        orderId: order.id,
        requestId: leadRequest.id,
      },
    });
    if (transaction.reference !== reference || !isPaystackCheckoutUrl(transaction.authorization_url)) {
      throw new Error("Paystack returned an invalid checkout response.");
    }

    await updateBusinessMemoryRecord(session.organizationId, order.id, session.id, {
      data: {
        ...order.data,
        paymentStatus: "pending",
        paymentReference: reference,
        authorizationUrl: transaction.authorization_url,
      },
    });
    await publishWorkspaceRefresh(session.organizationId);
    return NextResponse.json({ success: true, authorizationUrl: transaction.authorization_url });
  } catch (error) {
    console.error("Could not initialize Paystack lead checkout.", error instanceof Error ? error.message : "Unknown error");
    await updateBusinessMemoryRecord(session.organizationId, order.id, session.id, {
      status: "failed",
      data: { ...order.data, paymentStatus: "failed" },
    });
    return NextResponse.json({ error: "Checkout could not be started. Please try again or contact support." }, { status: 502 });
  }
}
