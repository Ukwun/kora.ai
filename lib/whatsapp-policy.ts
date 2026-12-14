import { query } from "./db";

export function normalizeWhatsAppPhone(value: string) {
  return value.replace(/\D/g, "");
}

export async function validateWhatsAppOutboundPolicy(input: { organizationId: string; phone: string; templateId?: string }) {
  const phone = normalizeWhatsAppPhone(input.phone);
  const consent = await query<{ status: "unknown" | "opted_in" | "opted_out" }>(
    `SELECT status FROM whatsapp_consents WHERE organization_id=$1 AND phone=$2 LIMIT 1`,
    [input.organizationId, phone],
  );
  if (consent.rows[0]?.status !== "opted_in") {
    throw new Error("A current, recorded WhatsApp opt-in is required before outbound messaging.");
  }

  const recentInbound = await query<{ id: string }>(
    `SELECT id FROM whatsapp_messages WHERE organization_id=$1 AND direction='inbound' AND (from_phone=$2 OR to_phone=$2) AND created_at >= NOW() - INTERVAL '24 hours' ORDER BY created_at DESC LIMIT 1`,
    [input.organizationId, phone],
  );
  if (recentInbound.rows[0]) return { phone, consent: consent.rows[0].status, withinCustomerServiceWindow: true, template: null };
  if (!input.templateId) throw new Error("A Meta-approved template is required outside the 24-hour customer-service window.");

  const template = await query<{ id: string; name: string; language: string; status: string; providerTemplateId?: string }>(
    `SELECT id, name, language, status, provider_template_id AS "providerTemplateId" FROM whatsapp_templates WHERE id=$1 AND organization_id=$2 LIMIT 1`,
    [input.templateId, input.organizationId],
  );
  const approved = template.rows[0];
  if (!approved || approved.status !== "approved" || !approved.providerTemplateId) {
    throw new Error("The selected WhatsApp template is not approved by Meta for this workspace.");
  }
  return { phone, consent: consent.rows[0].status, withinCustomerServiceWindow: false, template: approved };
}
