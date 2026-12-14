import { NextRequest, NextResponse } from "next/server";
import { findUserByEmail, listUserMemberships } from "@/lib/store";
import { getSessionFromRequest } from "@/lib/session";
import { createActivityTokenRequest } from "@/lib/realtime";

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const user = await findUserByEmail(session.email);
  if (!user || user.id !== session.id) return NextResponse.json({ error: "Session account could not be verified." }, { status: 401 });

  const memberships = await listUserMemberships(user.id);
  const membership = memberships.find((entry) => entry.organizationId === session.organizationId);
  if (!membership || membership.role !== session.role) return NextResponse.json({ error: "Active workspace membership could not be verified." }, { status: 403 });

  try {
    const tokenRequest = await createActivityTokenRequest(session.organizationId, session.id);
    return NextResponse.json(tokenRequest, { headers: { "Cache-Control": "private, no-store, max-age=0" } });
  } catch (error) {
    console.error("Could not issue a realtime token.", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ error: "Realtime updates are unavailable." }, { status: 503 });
  }
}
