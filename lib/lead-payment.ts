import { createPayment } from "./operations";
import { listBusinessMemoryRecords, updateBusinessMemoryRecord } from "./business-memory-records";
import { leadPackages, type LeadPackageId } from "./lead-service-packages";
import { verifyPaystackTransaction } from "./paystack";
import { notifyOrganization } from "./notifications";

type PaystackMetadata = {
  organizationId?: string;
  orderId?: string;
  requestId?: string;
};

function parseMetadata(value: unknown): PaystackMetadata | null {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object") return null;
  const metadata = value as Record<string, unknown>;
  return {
    organizationId: typeof metadata.organizationId === "string" ? metadata.organizationId : undefined,
    orderId: typeof metadata.orderId === "string" ? metadata.orderId : undefined,
    requestId: typeof metadata.requestId === "string" ? metadata.requestId : undefined,
  };
}

export async function settleLeadCheckout(reference: string) {
  const transaction = await verifyPaystackTransaction(reference);
  if (transaction.status !== "success" || transaction.reference !== reference) {
    throw new Error("Paystack has not confirmed this payment.");
  }

  const metadata = parseMetadata(transaction.metadata);
  if (!metadata?.organizationId || !metadata.orderId || !metadata.requestId) {
    throw new Error("The confirmed payment is not associated with a lead order.");
  }

  const records = await listBusinessMemoryRecords(metadata.organizationId, 500);
  const order = records.find((record) => record.id === metadata.orderId && record.entityType === "lead_order");
  if (!order || order.data.leadRequestId !== metadata.requestId || order.data.paymentReference !== reference) {
    throw new Error("The confirmed payment does not match an active lead order.");
  }

  const packageId = order.data.package as LeadPackageId;
  const selectedPackage = leadPackages[packageId];
  const expectedAmountKobo = selectedPackage?.priceNGN ? selectedPackage.priceNGN * 100 : 0;
  if (
    !selectedPackage
    || Number(order.data.amountKobo) !== expectedAmountKobo
    || transaction.amount !== expectedAmountKobo
    || transaction.currency !== "NGN"
  ) {
    throw new Error("The confirmed payment amount does not match the lead order.");
  }

  await createPayment({
    organizationId: order.organizationId,
    amount: transaction.amount / 100,
    currency: transaction.currency,
    provider: "paystack",
    providerReference: reference,
    status: "received",
    receivedAt: new Date().toISOString(),
  }, order.createdBy);

  if (order.status !== "paid") {
    const paidAt = new Date().toISOString();
    await updateBusinessMemoryRecord(order.organizationId, order.id, "system", {
      status: "paid",
      data: { ...order.data, paymentStatus: "paid", paidAt },
    });
    const request = records.find((record) => record.id === metadata.requestId && record.entityType === "lead_request");
    if (request) {
      await updateBusinessMemoryRecord(request.organizationId, request.id, "system", {
        data: { ...request.data, paymentStatus: "paid", paidAt, leadOrderId: order.id },
      });
    }
    await notifyOrganization({
      organizationId: order.organizationId,
      actorUserId: "system",
      userIds: [order.createdBy],
      event: "leadUpdate",
      title: "Lead package payment confirmed",
      body: `${selectedPackage.label} is paid and ready for fulfillment.`,
      data: { orderId: order.id, paymentReference: reference },
    });
  }

  return { orderId: order.id, organizationId: order.organizationId };
}
