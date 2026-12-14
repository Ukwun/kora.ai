import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getSessionFromRequest } from "@/lib/session";
import { canPerformAction } from "@/lib/security";

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canPerformAction(session, "view_team_data")) return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
  try {
    const result = await query<{ id: string; phoneNumberId: string }>(`SELECT id, phone_number_id AS "phoneNumberId" FROM whatsapp_connections WHERE organization_id=$1 AND status='active' ORDER BY created_at DESC`, [session.organizationId]);
    return NextResponse.json({ success: true, data: result.rows });
  } catch {
    return NextResponse.json({ error: "WhatsApp persistence is not available until PostgreSQL is configured." }, { status: 503 });
  }
}
