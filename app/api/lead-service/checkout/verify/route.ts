import { NextRequest, NextResponse } from "next/server";
import { settleLeadCheckout } from "@/lib/lead-payment";

export async function GET(request: NextRequest) {
  const reference = request.nextUrl.searchParams.get("reference")?.trim();
  if (!reference || reference.length > 100) {
    return NextResponse.redirect(new URL("/dashboard?lead_payment=failed", request.url));
  }

  try {
    await settleLeadCheckout(reference);
    return NextResponse.redirect(new URL("/dashboard?lead_payment=success", request.url));
  } catch (error) {
    console.error("Paystack lead checkout verification failed.", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.redirect(new URL("/dashboard?lead_payment=failed", request.url));
  }
}
