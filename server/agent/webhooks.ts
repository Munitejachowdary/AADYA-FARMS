import { timingSafeEqual } from "node:crypto";
import { env } from "cloudflare:workers";
import type { Channel, Input } from "./brain";

const bytes = (s: string) => new TextEncoder().encode(s);
export async function equalSecret(value: string, expected?: string) {
  if (!expected || !value) return false;
  const a = await crypto.subtle.digest("SHA-256", bytes(value));
  const b = await crypto.subtle.digest("SHA-256", bytes(expected));
  return timingSafeEqual(new Uint8Array(a), new Uint8Array(b));
}

export async function authorizeWebhook(channel: Channel, request: Request, raw: string) {
  if (channel === "whatsapp" && request.headers.has("x-hub-signature-256")) {
    const match = /^sha256=([a-f0-9]{64})$/i.exec(request.headers.get("x-hub-signature-256") || "");
    if (!match || !env.META_APP_SECRET) return false;
    const key = await crypto.subtle.importKey("raw", bytes(env.META_APP_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    return crypto.subtle.verify("HMAC", key, Uint8Array.from(match[1].match(/../g)!, h => parseInt(h, 16)), bytes(raw));
  }
  const secret = channel === "call" ? env.AGENT_CALL_TOKEN : env.AGENT_WHATSAPP_TOKEN;
  return equalSecret(request.headers.get("authorization") || "", secret && "Bearer " + secret);
}

export function object(value: unknown): Input {
  return typeof value === "object" && value && !Array.isArray(value) ? value as Input : {};
}
const list = (v: unknown) => Array.isArray(v) ? v.map(object) : [];
// A thumbs-up or a notice from WhatsApp needs no answer.
const SILENT = ["reaction", "system", "unsupported"];
export function webhookEvents(channel: Channel, body: Input): Input[] {
  if (channel === "call") return [{ phone: body.From ?? body.phone, text: body.Transcript ?? body.SpeechResult ?? body.text,
    eventId: body.eventId ?? (body.CallSid && body.turnId ? body.CallSid + ":" + body.turnId : undefined) }];
  if (body.object === "whatsapp_business_account") {
    // One Meta app can have several numbers. Answer only the farm's own number.
    const ours = (value: Input) => !env.META_PHONE_NUMBER_ID || object(value.metadata).phone_number_id === env.META_PHONE_NUMBER_ID;
    return list(body.entry).flatMap(entry => list(entry.changes)).map(change => object(change.value)).filter(ours)
      .flatMap(value => list(value.messages)).filter(message => !SILENT.includes(String(message.type)))
      .map(message => ({ phone: message.from, text: object(message.text).body, eventId: message.id }));
  }
  if (body.owner === true || body.eventType && body.eventType !== "message") return [];
  const data = object(body.data);
  const message = object(data.message ?? body.message);
  const sender = object(data.contact);
  return [{ phone: body.waId ?? sender.phone_number ?? message.from ?? body.phone ?? body.from,
    text: body.text ?? message.text ?? object(message.message_content).text ?? body.message,
    eventId: body.whatsappMessageId ?? message.id ?? body.messageId ?? body.eventId }];
}
