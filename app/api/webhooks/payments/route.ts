import { createHmac, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createPayment } from "@/lib/operations";
import { createBusinessMemoryRecord, listBusinessMemoryRecords, updateBusinessMemoryRecord } from "@/lib/business-memory-records";
import { notifyOrganization } from "@/lib/notifications";
import { settleLeadCheckout } from "@/lib/lead-payment";
import { claimIdempotencyKey, completeIdempotencyKey, releaseIdempotencyKey } from "@/lib/idempotency";

function validSignature(rawBody: string, signature: string | null) {
  const secret = process.env.PAYMENT_WEBHOOK_SECRET;
  if (!secret || !signature) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const received = Buffer.from(signature, "utf8");
  const actual = Buffer.from(expected, "utf8");
  return received.length === actual.length && timingSafeEqual(received, actual);
}

function validPaystackSignature(rawBody: string, signature: string | null) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret || !signature || !/^[a-f\d]{128}$/i.test(signature)) return false;
  const expected = createHmac("sha512", secret).update(rawBody).digest("hex");
  const received = Buffer.from(signature, "hex");
  const actual = Buffer.from(expected, "hex");
  return received.length === actual.length && timingSafeEqual(received, actual);
}

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const paystackSignature = request.headers.get("x-paystack-signature");
  if (paystackSignature) {
    if (!validPaystackSignature(rawBody, paystackSignature)) {
      return NextResponse.json({ error: "Invalid Paystack webhook signature" }, { status: 401 });
    }
    let paystackPayload: { event?: string; data?: { reference?: string } };
    try {
      paystackPayload = JSON.parse(rawBody) as typeof paystackPayload;
    } catch {
      return NextResponse.json({ error: "Invalid Paystack webhook JSON" }, { status: 400 });
    }
    if (paystackPayload.event !== "charge.success") return NextResponse.json({ received: true, ignored: true });
    const reference = paystackPayload.data?.reference;
    if (!reference) return NextResponse.json({ error: "Missing Paystack transaction reference" }, { status: 400 });
    try {
      const duplicate = await claimIdempotencyKey("paystack:charge.success", reference);
      if (duplicate) return NextResponse.json(duplicate.body, { status: duplicate.status });
      await settleLeadCheckout(reference);
      await completeIdempotencyKey("paystack:charge.success", reference, { status: 200, body: { received: true } });
      return NextResponse.json({ received: true });
    } catch (error) {
      await releaseIdempotencyKey("paystack:charge.success", reference);
      console.error("Could not process Paystack webhook.", error instanceof Error ? error.message : "Unknown error");
      return NextResponse.json({ error: "Paystack payment could not be verified." }, { status: 502 });
    }
  }

  const signature = request.headers.get("x-webhook-signature") ?? request.headers.get("verif-hash");
  if (!validSignature(rawBody, signature)) return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
  let payload: { data?: { amount?: number; currency?: string; id?: string; customer?: { id?: string }; invoiceId?: string; metadata?: { organizationId?: string; subscriptionId?: string } }; provider?: string };
  try { payload = JSON.parse(rawBody) as typeof payload; } catch { return NextResponse.json({ error: "Invalid webhook JSON" }, { status: 400 }); }
  const data = payload.data;
  if (!data?.amount || !Number.isFinite(Number(data.amount)) || Number(data.amount) <= 0 || !data.id) return NextResponse.json({ error: "Invalid payment payload" }, { status: 400 });
  const organizationId = data.metadata?.organizationId;
  if (!organizationId) return NextResponse.json({ error: "Missing organization mapping" }, { status: 400 });
  const idempotencyKey = `${payload.provider ?? "payment_provider"}:${data.id}`;
  const duplicate = await claimIdempotencyKey("payment:webhook", idempotencyKey);
  if (duplicate) return NextResponse.json(duplicate.body, { status: duplicate.status });
  const existing = await listBusinessMemoryRecords(organizationId, 500);
  if (existing.some((record) => record.entityType === "webhook_event" && record.data.providerReference === data.id)) {
    await completeIdempotencyKey("payment:webhook", idempotencyKey, { status: 200, body: { received: true, duplicate: true } });
    return NextResponse.json({ received: true, duplicate: true });
  }
  try {
    await createPayment({ organizationId, amount: data.amount, currency: data.currency ?? "NGN", provider: payload.provider ?? "payment_provider", providerReference: data.id, invoiceId: data.invoiceId, customerId: data.customer?.id, status: "received", receivedAt: new Date().toISOString() });
    await createBusinessMemoryRecord({ organizationId, createdBy: "system", entityType: "webhook_event", title: `Payment webhook ${data.id}`, summary: "A payment provider webhook was processed.", data: { providerReference: data.id, provider: payload.provider ?? "payment_provider" }, status: "processed", source: "integration", verificationStatus: "verified", tags: ["webhook", "payment"] });
    if (data.metadata?.subscriptionId) {
      const subscription = (await listBusinessMemoryRecords(organizationId, 200)).find((record) => record.id === data.metadata?.subscriptionId && record.entityType === "lead_subscription");
      if (subscription) await updateBusinessMemoryRecord(organizationId, subscription.id, "system", { status: "active", data: { ...subscription.data, status: "active", paymentStatus: "paid", paymentReference: data.id } });
    }
    await notifyOrganization({ organizationId, event: "integrationEvent", title: "Payment received", body: `A payment of ${data.currency ?? "NGN"} ${data.amount} was received.`, data: { providerReference: data.id } });
    await completeIdempotencyKey("payment:webhook", idempotencyKey, { status: 200, body: { received: true } });
    return NextResponse.json({ received: true });
  } catch (error) {
    await releaseIdempotencyKey("payment:webhook", idempotencyKey);
    throw error;
  }
}
