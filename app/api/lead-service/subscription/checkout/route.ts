import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/session";

export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ error: "Automatic lead-service subscriptions have been retired. Packages are billed monthly per order, without automatic renewal; use the approved package checkout." }, { status: 410 });
}
