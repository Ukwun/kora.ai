import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/session";
import { buildDailyBriefing } from "@/lib/daily-briefing";
import { canPerformAction } from "@/lib/security";
import { listBusinessMemoryRecords } from "@/lib/business-memory-records";
import { getBusinessProfile } from "@/lib/business-memory";
import { listOrganizationRecords } from "@/lib/operations";
import type { Customer, Invoice, Task } from "@/lib/store";

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const organizationId = session.organizationId;
  const teamAccess = canPerformAction(session, "view_team_data") || canPerformAction(session, "all_data_access");
  const [customers, invoices, tasks] = await Promise.all([
    listOrganizationRecords<Customer>("customers", organizationId, { limit: 1000 }),
    listOrganizationRecords<Invoice>("invoices", organizationId, { limit: 1000 }),
    listOrganizationRecords<Task>("tasks", organizationId, { limit: 1000 }),
  ]);
  const visibleCustomers = customers.filter((customer) => teamAccess || customer.createdBy === session.id);
  const visibleInvoices = invoices.filter((invoice) => teamAccess || invoice.createdBy === session.id);
  const visibleTasks = tasks.filter((task) => teamAccess || task.createdBy === session.id || task.assignedTo === session.id);
  const memory = await listBusinessMemoryRecords(organizationId, 500);
  const visibleMemory = memory.filter((record) => teamAccess || record.createdBy === session.id);
  const profile = await getBusinessProfile(session.id, organizationId);
  const briefing = buildDailyBriefing({
    customers: visibleCustomers,
    invoices: visibleInvoices,
    tasks: visibleTasks,
    memory: visibleMemory,
    profile: { mainChallenge: profile?.mainChallenge },
  });

  return NextResponse.json({ success: true, data: briefing }, { headers: { "Cache-Control": "private, no-store, max-age=0" } });
}
