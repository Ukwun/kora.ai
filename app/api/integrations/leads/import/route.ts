import { createHmac, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { listBusinessMemoryRecords } from "@/lib/business-memory-records";
import { createVerifiedLeadDelivery, leadDeliverySchema } from "@/lib/lead-fulfillment";

const importSchema = z.object({
  organizationId: z.string().min(1).max(160),
  orderId: z.string().min(1).max(160),
  leads: z.array(leadDeliverySchema.safeExtend({ providerLeadId: z.string().trim().min(1).max(160) })).min(1).max(200),
}).refine((value) => new Set(value.leads.map((lead) => lead.providerLeadId)).size === value.leads.length, {
  message: "Each provider lead identifier must be unique within the import.",
});

function isValidSignature(timestamp: string, rawBody: string, signature: string) {
  const secret = process.env.LEAD_IMPORT_WEBHOOK_SECRET;
  if (!secret || !/^[a-f\d]{64}$/i.test(signature)) return false;
  const timestampSeconds = Number(timestamp);
  if (!Number.isInteger(timestampSeconds) || Math.abs(Date.now() / 1000 - timestampSeconds) > 300) return false;

  const expected = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  const actualBytes = Buffer.from(signature, "hex");
  const expectedBytes = Buffer.from(expected, "hex");
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

export async function POST(request: NextRequest) {
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 1_000_000) return NextResponse.json({ error: "Lead import payload is too large." }, { status: 413 });
  const secret = process.env.LEAD_IMPORT_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Lead import is not configured." }, { status: 503 });

  const timestamp = request.headers.get("x-kora-timestamp") ?? "";
  const signature = request.headers.get("x-kora-signature")?.replace(/^sha256=/i, "") ?? "";
  const rawBody = await request.text();
  if (rawBody.length > 1_000_000) return NextResponse.json({ error: "Lead import payload is too large." }, { status: 413 });
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    return NextResponse.json({ error: "Lead import content type must be application/json." }, { status: 415 });
  }
  if (!isValidSignature(timestamp, rawBody, signature)) {
    return NextResponse.json({ error: "Invalid or expired lead import signature." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody) as unknown;
  } catch {
    return NextResponse.json({ error: "Invalid lead import JSON." }, { status: 400 });
  }
  const parsed = importSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Lead records do not match the verified import format." }, { status: 400 });

  const records = await listBusinessMemoryRecords(parsed.data.organizationId, 500);
  const order = records.find((record) =>
    record.id === parsed.data.orderId
    && record.entityType === "lead_order"
    && record.status === "paid",
  );
  if (!order) return NextResponse.json({ error: "A paid lead package is required for this import." }, { status: 409 });

  const results: Array<{ providerLeadId: string; leadId?: string; error?: string }> = [];
  for (const lead of parsed.data.leads) {
    try {
      const result = await createVerifiedLeadDelivery({
        organizationId: parsed.data.organizationId,
        orderId: parsed.data.orderId,
        actorUserId: "system",
        actorEmail: "external lead source",
        lead,
        verificationMethod: "external_provider",
      });
      results.push({ providerLeadId: lead.providerLeadId, leadId: result.lead.id });
    } catch (error) {
      results.push({
        providerLeadId: lead.providerLeadId,
        error: error instanceof Error ? error.message : "Lead could not be imported.",
      });
    }
  }

  const failures = results.filter((result) => result.error);
  return NextResponse.json({
    success: failures.length === 0,
    imported: results.length - failures.length,
    failed: failures.length,
    results,
  }, { status: failures.length ? 207 : 201 });
}
