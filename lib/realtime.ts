import * as Ably from "ably";
import type { ActivityEvent } from "./store";

const channelForOrganization = (organizationId: string) => `kora:organization:${organizationId}:activity`;

let restClient: Ably.Rest | null = null;

function getRestClient() {
  const apiKey = process.env.ABLY_API_KEY;
  if (!apiKey) throw new Error("Realtime updates are not configured.");
  restClient ??= new Ably.Rest({ key: apiKey });
  return restClient;
}

export async function createActivityTokenRequest(organizationId: string, userId: string) {
  return getRestClient().auth.createTokenRequest({
    clientId: userId,
    capability: JSON.stringify({ [channelForOrganization(organizationId)]: ["subscribe"] }),
    ttl: 30 * 60 * 1000,
  });
}

export async function publishActivityEvent(event: ActivityEvent) {
  if (!process.env.ABLY_API_KEY) return;
  try {
    await getRestClient().channels.get(channelForOrganization(event.organizationId)).publish("activity", event);
  } catch (error) {
    console.error("Could not publish a realtime activity update.", error instanceof Error ? error.message : "Unknown error");
  }
}

export async function publishWorkspaceRefresh(organizationId: string) {
  if (!process.env.ABLY_API_KEY) return;
  try {
    await getRestClient().channels.get(channelForOrganization(organizationId)).publish("refresh", { organizationId });
  } catch (error) {
    console.error("Could not publish a realtime workspace refresh.", error instanceof Error ? error.message : "Unknown error");
  }
}
