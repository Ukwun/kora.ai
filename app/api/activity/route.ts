import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/session";
import { listOrganizationActivity } from "@/lib/operations";
import { canPerformAction } from "@/lib/security";

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canPerformAction(session, "view_own_data") && !canPerformAction(session, "view_team_data")) return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
  const teamAccess = canPerformAction(session, "view_team_data") || canPerformAction(session, "all_data_access");
  const page = Math.max(Number(request.nextUrl.searchParams.get("page") ?? "1") || 1, 1);
  const limit = Math.min(Math.max(Number(request.nextUrl.searchParams.get("limit") ?? "50") || 50, 1), 100);
  const events = await listOrganizationActivity(session.organizationId, { limit, offset: (page - 1) * limit });
  const visibleEvents = events
    .filter((event) => teamAccess || event.actorUserId === session.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return NextResponse.json({ success: true, data: visibleEvents, page, limit, hasMore: events.length === limit });
}
