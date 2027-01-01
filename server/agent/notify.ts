import { env } from "cloudflare:workers";

// The URL belongs to the farm's trusted delivery adapter, never to a caller.
export async function notify(payload: object) {
  if (!env.AGENT_RELAY_URL?.startsWith("https://") || !env.AGENT_RELAY_TOKEN) return false;
  try {
    const result = await fetch(env.AGENT_RELAY_URL, {
      // Cloudflare refuses redirect: "error". With "manual" a redirect counts as a failure below.
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(4000),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.AGENT_RELAY_TOKEN },
      body: JSON.stringify(payload),
    });
    return result.ok;
  } catch { return false; }
}

export const relayReady = () => !!env.AGENT_RELAY_URL;

type Delivery = { customerId: string; date: string; item: string; rideDelivery?: boolean };
export async function feedbackPrompts(before: Record<string, unknown> | null, after: Record<string, unknown>) {
  if (!relayReady() || !before) return;
  const { phoneNumber, istDate } = await import("./lib");
  const date = istDate();
  const delivered = (row: Delivery) => row.date === date && (row.rideDelivery || row.item === "Milk");
  const previous = new Set((before.entries as Delivery[]).filter(delivered).map(row => row.customerId));
  const added = new Set((after.entries as Delivery[]).filter(delivered).map(row => row.customerId));
  const customers = after.customers as { id: string; phone: string }[];
  const prompts = customers.filter(c => added.has(c.id) && !previous.has(c.id) && phoneNumber(c.phone))
    .map(c => ({ phone: phoneNumber(c.phone), id: c.id + ":" + date }));
  if (prompts.length) await notify({ type: "FEEDBACK_REQUEST", prompts, text: "Paalu ela undi andi? 1–5 rating, comment cheppandi." });
}
