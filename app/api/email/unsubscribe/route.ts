import { NextRequest, NextResponse } from "next/server";
import { listBusinessMemoryRecords, updateBusinessMemoryRecord } from "@/lib/business-memory-records";
import { updateOrganizationRecord, listOrganizationRecords } from "@/lib/operations";
import { updateUserMarketingEmailPreference } from "@/lib/store";
import { verifyMarketingUnsubscribeToken } from "@/lib/marketing-email";
import type { Customer } from "@/lib/store";

function readTarget(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token");
  return token ? verifyMarketingUnsubscribeToken(token) : null;
}

export async function GET(request: NextRequest) {
  if (!readTarget(request)) {
    return new Response("<!doctype html><html><body><h1>Invalid unsubscribe link</h1><p>This link could not be verified.</p></body></html>", {
      status: 400,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  const token = request.nextUrl.searchParams.get("token") ?? "";
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Email preferences</title><body style="font:16px system-ui;max-width:560px;margin:12vh auto;padding:24px;color:#171421"><h1>Unsubscribe from marketing emails</h1><p>Confirm to stop receiving marketing emails. Transactional account and service notices are unaffected.</p><form method="post" action="/api/email/unsubscribe?token=${token}"><button style="padding:12px 18px;background:#6d28d9;color:white;border:0;border-radius:8px;font-size:16px">Unsubscribe</button></form></body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest) {
  const tokenFromBody = request.headers.get("content-type")?.includes("application/x-www-form-urlencoded")
    ? String((await request.formData().catch(() => new FormData())).get("token") ?? "")
    : "";
  const target = readTarget(request) ?? (tokenFromBody ? verifyMarketingUnsubscribeToken(tokenFromBody) : null);
  if (!target) return NextResponse.json({ error: "This unsubscribe link is invalid or expired." }, { status: 400 });

  if (target.audience === "user") {
    const updated = await updateUserMarketingEmailPreference(target.userId, false);
    if (!updated) return NextResponse.json({ error: "Email preference could not be updated." }, { status: 404 });
  } else if (target.audience === "customer") {
    const customers = await listOrganizationRecords<Customer>("customers", target.organizationId);
    const customer = customers.find((entry) => entry.id === target.customerId);
    if (!customer) return NextResponse.json({ error: "Email preference could not be updated." }, { status: 404 });
    await updateOrganizationRecord("customers", target.organizationId, customer.id, {
      marketingEmailOptIn: false,
      marketingEmailOptOutAt: new Date().toISOString(),
    });
  } else {
    const records = await listBusinessMemoryRecords(target.organizationId, 500);
    const lead = records.find((record) => record.id === target.leadId && record.entityType === "lead_delivery");
    if (!lead) return NextResponse.json({ error: "Email preference could not be updated." }, { status: 404 });
    await updateBusinessMemoryRecord(target.organizationId, lead.id, "system", {
      data: { ...lead.data, marketingEmailOptIn: false, marketingEmailOptOutAt: new Date().toISOString() },
    });
  }

  return NextResponse.json({ success: true, message: "You have been unsubscribed from marketing emails. Transactional service notices are unaffected." });
}
