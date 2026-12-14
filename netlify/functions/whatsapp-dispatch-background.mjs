export default async function whatsappDispatchBackground(request) {
  const secret = process.env.WHATSAPP_QUEUE_SECRET;
  const siteUrl = process.env.APP_URL || process.env.URL;
  if (!secret || !siteUrl || request.headers.get("authorization") !== `Bearer ${secret}`) return new Response("Unauthorized", { status: 401 });
  const response = await fetch(new URL("/api/internal/whatsapp/dispatch", siteUrl), { method: "POST", headers: { authorization: `Bearer ${secret}` } });
  if (!response.ok) throw new Error(`WhatsApp dispatch failed (${response.status}).`);
  return new Response("WhatsApp dispatch completed.", { status: 200 });
}
