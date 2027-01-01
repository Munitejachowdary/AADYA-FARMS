// Sends replies through Meta's WhatsApp Cloud API. It stays off until both
// META_ACCESS_TOKEN and META_PHONE_NUMBER_ID are set on the Worker.
//
// Meta delivers plain text only within 24 hours of the customer's last message,
// so this answers customers. It cannot start a conversation.
import { env } from "cloudflare:workers";

const API = "https://graph.facebook.com/v27.0";
const MAX_TEXT = 4096;

export const whatsAppReady = () => !!env.META_ACCESS_TOKEN && /^\d+$/.test(env.META_PHONE_NUMBER_ID || "");

// "phone" is the ten-digit number the ledger uses. True means Meta accepted the message.
export async function sendWhatsApp(phone: string, text: string): Promise<boolean> {
  if (!whatsAppReady() || !/^\d{10}$/.test(phone) || !text) return false;
  const body = JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: "91" + phone,
    type: "text", text: { preview_url: false, body: text.slice(0, MAX_TEXT) } });
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(`${API}/${env.META_PHONE_NUMBER_ID}/messages`, {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(5000), body,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.META_ACCESS_TOKEN },
      });
      if (response.ok) return true;
      // Meta's own trouble is worth one more try. Any other refusal would only repeat.
      if (response.status >= 500 && attempt === 1) continue;
      const answer = await response.json().catch(() => null) as { error?: { code?: number } } | null;
      // The code says what is wrong, see docs/whatsapp.md. Never log the customer or the message.
      console.error("WhatsApp reply refused", response.status, answer?.error?.code ?? "no code");
      return false;
    } catch (error) {
      // No second try here: the message may have arrived, and nobody wants it twice.
      console.error("WhatsApp could not be reached", error instanceof Error ? error.name : "unknown");
      return false;
    }
  }
}
