import core from "../../public/ledger/ledger-core.js";

export type Intent = "PAUSE" | "FEEDBACK" | "REFERRAL" | "NEW_ORDER" | "CHECK_DUE" | "UNKNOWN";
export type Customer = { id: string; name: string; address: string; phone: string };
export type Dates = { startDate: string; endDate: string };

export const istDate = (now = Date.now()) => new Date(now + 330 * 60000).toISOString().slice(0, 10);
export const addDays = (iso: string, days: number) =>
  new Date(Date.parse(iso + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);

export function phoneNumber(input: unknown) {
  if (typeof input !== "string" && typeof input !== "number") return "";
  const raw = String(input).trim();
  if (!/^\+?[\d ()-]+$/.test(raw)) return "";
  const digits = raw.replace(/\D/g, "");
  return /^(?:91|0)?\d{10}$/.test(digits) ? digits.slice(-10) : "";
}

export function findCustomerByPhone(data: { customers: Customer[] }, input: unknown) {
  const phone = phoneNumber(input);
  if (!phone) return undefined;
  const matches = data.customers.filter(c => String(c.phone || "").replace(/\D/g, "").slice(-10) === phone);
  return matches.length > 1 ? null : matches[0];
}

const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const weekdays = "sun mon tue wed thu fri sat".split(" ");
const month = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const day = "\\d{1,2}(?:st|nd|rd|th)?";
const dateToken = new RegExp(`\\b(?:\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}/\\d{1,2}/\\d{4}|today|tomorrow|repu|n[eē]du|ivala|next\\s+(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:${day}\\s+(?:${month})|(?:${month})\\s+${day})(?:,?\\s+\\d{4})?)\\b`, "gi");
const compactRange = new RegExp(`\\b(${month})\\s+(${day})\\s*(?:to|[-–])\\s*(${day})(?:,?\\s+(\\d{4}))?\\b`, "gi");
const pad = (n: number) => String(n).padStart(2, "0");
function dateValue(token: string, today: string) {
  if (/^(today|n[eē]du|ivala)$/.test(token)) return today;
  if (/^(tomorrow|repu)$/.test(token)) return addDays(today, 1);
  if (token.startsWith("next")) {
    const target = weekdays.indexOf(token.split(/\s+/)[1].slice(0, 3));
    return addDays(today, (target - new Date(today).getUTCDay() + 7) % 7 || 7);
  }
  if (token.includes("-")) return token;
  const numbers = token.match(/\d+/g)!.map(Number);
  const name = token.match(/[a-z]{3,}/)?.[0];
  const m = name ? months.indexOf(name.slice(0, 3)) + 1 : numbers[1];
  const year = token.match(/\d{4}$/)?.[0] ?? today.slice(0, 4);
  return `${year}-${pad(m)}-${pad(numbers[0])}`;
}

// No implicit rollover to next year. Ask for an explicit year for past dates.
export function parseDateFromText(input: string, today = istDate()): Dates | null {
  const text = input.toLowerCase().replace(/రేపు/g, "repu").replace(/ఈరోజు/g, "today")
    .replace(compactRange, (_, m, first, last, year) =>
      [m, first, year || "", "to", m, last, year || ""].join(" ").trim());
  const tokens = [...text.matchAll(dateToken)];
  const duration = text.match(/\b(\d+)\s*(?:days?|rojulu)\b/);
  if (!tokens.length && !duration) return null;
  const invalid = { startDate: "", endDate: "" };
  if (tokens.length > 2 || (tokens.length === 2 && (duration ||
      !/^\s*(?:to|through|until|nunchi|nundi|[-–])\s*$/.test(text.slice(tokens[0].index! + tokens[0][0].length, tokens[1].index))))) return invalid;
  if (tokens.length === 1 && /^\s*(?:(?:to|through|until)\b|[-–])\s*/.test(text.slice(tokens[0].index! + tokens[0][0].length))) return invalid;
  if (!tokens.length && /\b(?:from|starting|next|yesterday)\b/.test(text)) return invalid;
  if (duration && /(?:-|\d\.)\d+\s*(?:days?|rojulu)/.test(text)) return invalid;
  const startDate = tokens.length ? dateValue(tokens[0][0], today) : today;
  const days = Number(duration?.[1] || 1);
  if (!core.validDate(startDate) || days < 1 || days > 3650) return invalid;
  const endDate = tokens[1] ? dateValue(tokens[1][0], today) : addDays(startDate, days - 1);
  return core.validDate(endDate) ? { startDate, endDate } : invalid;
}

export const negated = (text: string) => /\b(?:do not|don't|never|cancel)\s+(?:pause|skip|stop|order)|\b(?:pause|stop)\s+(?:vaddu|vaddhu)\b/i.test(text);

export function detectIntent(input: string): Intent {
  const text = input.toLowerCase();
  if (negated(text)) return "UNKNOWN";
  if (/\b(?:friend|referr?al|refer|neighbou?r)\b|ఫ్రెండ్|స్నేహిత/.test(text)) return "REFERRAL";
  if (/\b(?:due|balance|outstanding|baaki|baki|bill)\b|బాకీ/.test(text)) return "CHECK_DUE";
  if (/\b(?:pause|skip|stop|vaddu|vaddhu|oddu|no milk|out of station|away for|do not deliver|don't deliver)\b|వద్దు|ఆపండి/.test(text)) return "PAUSE";
  if (/\b(?:feedback|rating|stars?|paalu ela undi|late|bagundi|baagundi|bal[ea]du|good|bad|complaint|excellent)\b|బాగుంది|ఆలస్యం|బాలేదు|\b[1-5]\/5\b/.test(text)) return "FEEDBACK";
  if (/\b(?:kavali|kaavali|new order|start milk|subscribe|daily|want milk|need milk|order milk|milk delivery)\b|కావాలి/.test(text)) return "NEW_ORDER";
  return "UNKNOWN";
}

export const tanglish = (text: string) => /[\u0c00-\u0c7f]|\b(?:andi|naku|naaku|paalu|palu|repu|vaddu|vaddhu|ivala|cheyandi|maa?|kuda|kavali|kaavali|bagundi|vachindi|nunchi|rojulu|baaki)\b/i.test(text);
export function formatReply(local: boolean, en: string, te: string) { return local ? te : en; }
export function shortDate(iso: string) {
  const n = Number(iso.slice(8));
  const suffix = n >= 11 && n <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] || "th";
  const m = months[Number(iso.slice(5, 7)) - 1];
  return n + suffix + " " + m[0].toUpperCase() + m.slice(1);
}
