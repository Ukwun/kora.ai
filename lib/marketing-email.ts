import { createHmac, timingSafeEqual } from "node:crypto";

export type MarketingUnsubscribeTarget =
  | { audience: "user"; userId: string }
  | { audience: "customer"; organizationId: string; customerId: string }
  | { audience: "lead"; organizationId: string; leadId: string };

function getSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("Email unsubscribe signing is not configured.");
  return secret;
}

export function isMarketingUnsubscribeConfigured() {
  return Boolean(process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32);
}

export function createMarketingUnsubscribeToken(target: MarketingUnsubscribeTarget) {
  const payload = Buffer.from(JSON.stringify(target)).toString("base64url");
  const signature = createHmac("sha256", getSecret()).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function verifyMarketingUnsubscribeToken(token: string): MarketingUnsubscribeTarget | null {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra || !/^[A-Za-z0-9_-]+$/.test(payload) || !/^[A-Za-z0-9_-]+$/.test(signature)) return null;
  let expected: Buffer;
  try {
    expected = createHmac("sha256", getSecret()).update(payload).digest();
  } catch {
    return null;
  }
  const received = Buffer.from(signature, "base64url");
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;
  try {
    const value: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!value || typeof value !== "object") return null;
    const target = value as Record<string, unknown>;
    if (target.audience === "user" && typeof target.userId === "string" && target.userId.length > 0) {
      return { audience: "user", userId: target.userId };
    }
    if (target.audience === "customer" && typeof target.organizationId === "string" && typeof target.customerId === "string") {
      return { audience: "customer", organizationId: target.organizationId, customerId: target.customerId };
    }
    if (target.audience === "lead" && typeof target.organizationId === "string" && typeof target.leadId === "string") {
      return { audience: "lead", organizationId: target.organizationId, leadId: target.leadId };
    }
    return null;
  } catch {
    return null;
  }
}

export function marketingEmailMarkup(body: string, unsubscribeUrl: string) {
  const escapedBody = body.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
  const escapedUrl = unsubscribeUrl.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
  return `<div style="white-space:pre-wrap">${escapedBody}</div><hr><p style="font-size:12px;color:#666">You received this because you opted in to email updates. <a href="${escapedUrl}">Unsubscribe</a></p>`;
}
