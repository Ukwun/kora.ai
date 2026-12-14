import { z } from "zod";
import { createBusinessMemoryRecord, listBusinessMemoryRecords } from "./business-memory-records";
import { leadPackages, type LeadPackageId } from "./lead-service-packages";
import { publishWorkspaceRefresh } from "./realtime";
import { getLeadComplianceRule, leadQualityCriteria } from "./lead-compliance";

const httpsUrl = z.string().url().refine((value) => new URL(value).protocol === "https:", "Evidence links must use HTTPS.");

export const leadDeliverySchema = z.object({
  providerLeadId: z.string().trim().min(1).max(160).optional(),
  name: z.string().trim().min(2).max(160),
  company: z.string().trim().min(2).max(160),
  jobTitle: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().max(40).optional(),
  country: z.string().trim().min(2).max(80),
  region: z.string().trim().max(100).optional(),
  industry: z.string().trim().max(100).optional(),
  companySize: z.enum(["any", "1-10", "11-50", "51-200", "201+"]).default("any"),
  age: z.coerce.number().int().min(18).max(100).optional(),
  professionalInterests: z.array(z.string().trim().min(2).max(80)).max(20).default([]),
  sourceUrl: httpsUrl,
  sourceEvidence: z.string().trim().min(10).max(1000),
  consentStatus: z.literal("explicit"),
  consentAt: z.string().datetime(),
  consentEvidenceUrl: httpsUrl,
  consentEvidence: z.string().trim().min(10).max(1000),
  marketingEmailOptIn: z.boolean().default(false),
  marketingConsentEvidence: z.string().trim().min(10).max(500).optional(),
  optOutMethod: z.string().trim().min(3).max(240),
  emailVerified: z.literal(true),
  companyRoleVerified: z.literal(true),
  qualityScore: z.coerce.number().int().min(3).max(5),
  verifiedAt: z.string().datetime(),
  replacementEligible: z.boolean(),
  replacesLeadId: z.string().min(1).optional(),
}).refine((lead) => {
  const consentTime = Date.parse(lead.consentAt);
  return Number.isFinite(consentTime) && consentTime <= Date.now();
}, { message: "Consent evidence cannot be dated in the future.", path: ["consentAt"] })
  .refine((lead) => {
    const verificationTime = Date.parse(lead.verifiedAt);
    return Number.isFinite(verificationTime)
      && verificationTime <= Date.now()
      && verificationTime >= Date.now() - 90 * 24 * 60 * 60 * 1000;
  }, { message: "Contact verification must be current (within the last 90 days).", path: ["verifiedAt"] })
  .refine((lead) => !lead.marketingEmailOptIn || Boolean(lead.marketingConsentEvidence), {
    message: "Marketing email requires separate, documented opt-in consent.",
    path: ["marketingConsentEvidence"],
  });

function normalizeCountry(value: string) {
  const normalized = value.trim().toLowerCase();
  const aliases: Record<string, string> = {
    uk: "united kingdom",
    gb: "united kingdom",
    us: "united states",
    usa: "united states",
  };
  return aliases[normalized] ?? normalized;
}

function matchesTargeting(
  lead: z.infer<typeof leadDeliverySchema>,
  targeting: Record<string, unknown>,
) {
  if (normalizeCountry(lead.country) !== normalizeCountry(String(targeting.country ?? ""))) return false;
  if (targeting.region && lead.region?.toLowerCase() !== String(targeting.region).toLowerCase()) return false;
  const requestedTitles = Array.isArray(targeting.jobTitles) ? targeting.jobTitles.filter((value): value is string => typeof value === "string") : [];
  if (!requestedTitles.some((title) => lead.jobTitle.toLowerCase().includes(title.toLowerCase()))) return false;
  const requestedIndustries = Array.isArray(targeting.industries) ? targeting.industries.filter((value): value is string => typeof value === "string") : [];
  if (requestedIndustries.length && !requestedIndustries.some((industry) => lead.industry?.toLowerCase().includes(industry.toLowerCase()))) return false;
  const requestedInterests = Array.isArray(targeting.interests) ? targeting.interests.filter((value): value is string => typeof value === "string") : [];
  if (requestedInterests.length && !requestedInterests.some((interest) => lead.professionalInterests.some((item) => item.toLowerCase().includes(interest.toLowerCase())))) return false;
  const minimumAge = typeof targeting.ageMin === "number" ? targeting.ageMin : undefined;
  const maximumAge = typeof targeting.ageMax === "number" ? targeting.ageMax : undefined;
  const age = lead.age;
  if ((minimumAge !== undefined || maximumAge !== undefined) && age === undefined) return false;
  if (minimumAge !== undefined && (age ?? 0) < minimumAge) return false;
  if (maximumAge !== undefined && (age ?? 0) > maximumAge) return false;
  const requestedSize = String(targeting.companySize ?? "any");
  return requestedSize === "any" || lead.companySize === requestedSize;
}

export async function createVerifiedLeadDelivery(input: {
  organizationId: string;
  orderId: string;
  actorUserId: string;
  actorEmail: string;
  lead: z.infer<typeof leadDeliverySchema>;
  verificationMethod: "manual_review" | "external_provider";
}) {
  const records = await listBusinessMemoryRecords(input.organizationId, 500);
  const order = records.find((record) => record.id === input.orderId && record.entityType === "lead_order" && record.status === "paid");
  if (!order) throw new Error("A paid lead package is required before leads can be added.");

  const request = records.find((record) => record.id === order.data.leadRequestId && record.entityType === "lead_request");
  if (!request) throw new Error("The targeting brief for this order could not be found.");

  const packageId = order.data.package as LeadPackageId;
  const selectedPackage = leadPackages[packageId];
  if (!selectedPackage) throw new Error("The package configuration for this order is invalid.");

  const existingLeads = records.filter((record) => record.entityType === "lead_delivery" && record.data.orderId === order.id);
  if (input.lead.providerLeadId) {
    const alreadyImported = existingLeads.find((record) => record.data.providerLeadId === input.lead.providerLeadId);
    if (alreadyImported) {
      if (String(alreadyImported.data.email).toLowerCase() !== input.lead.email.toLowerCase()) {
        throw new Error("The external lead identifier is already associated with a different contact.");
      }
      return { lead: alreadyImported, slot: Number(alreadyImported.data.packageSlot), packageSize: selectedPackage.prospects };
    }
  }
  const replacement = input.lead.replacesLeadId
    ? existingLeads.find((record) => record.id === input.lead.replacesLeadId && record.status === "replaced")
    : undefined;
  if (input.lead.replacesLeadId && !replacement) throw new Error("The lead selected for replacement is not eligible.");
  if (replacement && (!replacement.data.replacementEligible || existingLeads.some((record) => record.data.replacesLeadId === replacement.id))) {
    throw new Error("This lead is not eligible for another replacement.");
  }
  const occupiedSlots = new Set(existingLeads.filter((record) => record.status !== "rejected").map((record) => Number(record.data.packageSlot)).filter(Number.isInteger));
  const slot = replacement ? Number(replacement.data.packageSlot) : Array.from({ length: selectedPackage.prospects }, (_, index) => index + 1).find((candidate) => !occupiedSlots.has(candidate));
  if (!slot) throw new Error(`This order has reached its ${selectedPackage.prospects}-lead package limit.`);

  const duplicate = existingLeads.some((record) => String(record.data.email ?? "").toLowerCase() === input.lead.email.toLowerCase() && record.data.replacesLeadId !== replacement?.id);
  if (duplicate) throw new Error("This contact is already included in the package.");

  const targeting = request.data.targeting && typeof request.data.targeting === "object"
    ? request.data.targeting as Record<string, unknown>
    : {};
  if (!matchesTargeting(input.lead, targeting)) throw new Error("This contact does not match the customer's approved targeting brief.");

  const compliance = getLeadComplianceRule(input.lead.country);
  if (compliance.consent !== "explicit") throw new Error(`This region requires additional compliance review. Rule set: ${compliance.version}.`);

  const lead = await createBusinessMemoryRecord({
    organizationId: input.organizationId,
    createdBy: input.actorUserId,
    entityType: "lead_delivery",
    title: `${input.lead.name}${input.lead.company ? ` · ${input.lead.company}` : ""}`,
    summary: `${input.lead.jobTitle}${input.lead.company ? ` at ${input.lead.company}` : ""} · verified for ${input.lead.country}.`,
    data: {
      ...input.lead,
      orderId: order.id,
      leadRequestId: request.id,
      packageSlot: slot,
      replacesLeadId: replacement?.id,
      deliveryStatus: "queued",
      importedBy: input.actorEmail,
      importedAt: new Date().toISOString(),
      marketingEmailOptInAt: input.lead.marketingEmailOptIn ? new Date().toISOString() : undefined,
      verificationMethod: input.verificationMethod,
      complianceRule: compliance,
      qualityCriteria: leadQualityCriteria,
      replacementPolicy: compliance.refundPolicy,
    },
    status: "queued",
    source: input.verificationMethod === "external_provider" ? "integration" : "user_confirmed",
    verificationStatus: "verified",
    tags: ["lead-service", "fulfillment", input.lead.country.toLowerCase()],
  });

  await publishWorkspaceRefresh(input.organizationId);
  return { lead, slot, packageSize: selectedPackage.prospects };
}
