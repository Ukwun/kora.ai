import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPlatformAdminRequest } from "@/lib/platform-admin";
import { checkDistributedRateLimit, logAudit } from "@/lib/security";
import { readDatabase } from "@/lib/store";
import { isTransactionalEmailConfigured, sendTransactionalEmail } from "@/lib/email-provider";
import { createMarketingUnsubscribeToken, isMarketingUnsubscribeConfigured, marketingEmailMarkup } from "@/lib/marketing-email";

const campaignSchema = z.object({
  userIds: z.array(z.string().min(1).max(160)).min(1).max(20),
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(5000),
  confirmed: z.literal(true),
});

function isOptedIn(user: { accountStatus: string; emailVerified: boolean; marketingEmailOptIn?: boolean; marketingEmailOptOutAt?: string }) {
  return user.accountStatus === "active" && user.emailVerified && user.marketingEmailOptIn === true && !user.marketingEmailOptOutAt;
}

export async function GET(request: NextRequest) {
  const access = await getPlatformAdminRequest(request);
  if ("response" in access) return access.response;
  const database = await readDatabase();
  const recipients = database.users.filter(isOptedIn).map((user) => ({ id: user.id, name: user.name, email: user.email }));
  return NextResponse.json({
    success: true,
    data: { recipients, emailDeliveryConfigured: isTransactionalEmailConfigured() && isMarketingUnsubscribeConfigured() },
  }, { headers: { "Cache-Control": "private, no-store, max-age=0" } });
}

export async function POST(request: NextRequest) {
  const access = await getPlatformAdminRequest(request);
  if ("response" in access) return access.response;
  if (!(await checkDistributedRateLimit(`platform_admin_marketing_email_${access.session.id}`, 5, 60))) {
    return NextResponse.json({ error: "Too many platform email campaigns. Try again shortly." }, { status: 429 });
  }
  if (!isTransactionalEmailConfigured() || !isMarketingUnsubscribeConfigured()) {
    return NextResponse.json({ error: "Email delivery and unsubscribe signing must be configured before sending marketing campaigns." }, { status: 503 });
  }
  const parsed = campaignSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Select opted-in users and provide confirmed email content." }, { status: 400 });
  const database = await readDatabase();
  const recipients = parsed.data.userIds.map((id) => database.users.find((user) => user.id === id && isOptedIn(user)));
  if (recipients.some((user) => !user)) return NextResponse.json({ error: "Every selected user must have a verified account and active marketing consent." }, { status: 409 });

  const baseUrl = process.env.APP_URL ?? request.nextUrl.origin;
  const results = await Promise.allSettled(recipients.filter((user): user is NonNullable<typeof user> => Boolean(user)).map(async (user) => {
    const token = createMarketingUnsubscribeToken({ audience: "user", userId: user.id });
    const unsubscribeUrl = new URL("/api/email/unsubscribe", baseUrl);
    unsubscribeUrl.searchParams.set("token", token);
    const url = unsubscribeUrl.toString();
    return sendTransactionalEmail({
      to: user.email,
      subject: parsed.data.subject,
      text: `${parsed.data.body}\n\nYou received this because you opted in to Kora product emails. Unsubscribe: ${url}`,
      html: marketingEmailMarkup(parsed.data.body, url),
      headers: { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    });
  }));
  const failed = results.filter((result) => result.status === "rejected").length;
  await logAudit({
    userId: access.session.id,
    organizationId: access.session.organizationId,
    action: "data.create",
    resource: "platform_email_marketing_campaign",
    status: failed ? "failure" : "success",
    details: { recipientCount: recipients.length, sentCount: recipients.length - failed, failedCount: failed, subject: parsed.data.subject },
  });
  if (failed) console.error("Some platform marketing emails could not be delivered.", { failedCount: failed });
  return NextResponse.json({
    success: failed === 0,
    sent: recipients.length - failed,
    failed,
    message: failed ? "Some emails could not be delivered; check the send report before retrying." : "Kora product email sent to opted-in users.",
  }, { status: failed ? 207 : 201 });
}
