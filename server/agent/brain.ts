import core from "../../public/ledger/ledger-core.js";
import { addDays, detectIntent, findCustomerByPhone, formatReply, istDate, negated, parseDateFromText, phoneNumber, shortDate, tanglish } from "./lib";
import type { Customer, Dates, Intent } from "./lib";

export type Channel = "pause-order" | "feedback" | "referral" | "new-order" | "whatsapp" | "call";
export type Input = Record<string, unknown>;
type Pause = Dates & { customerId: string };
type Feedback = { id: string; customerId: string; phone: string; rating: number; comment: string; date: string; status: string; createdAt: number };
type Lead = { id: string; fromPhone: string; fromCustomerId: string | null; friendName: string; friendPhone: string; area: string; status: string; date: string; createdAt: number; order?: Order };
type Order = { routeId: string; defaultQty: number; defaultUnit: string };
type Field = "name" | "phone" | "address" | "routeId" | "quantity" | "unit" | "friendName" | "friendPhone" | "area" | "rating" | "date";
type Memory = { intent: Intent; local: boolean; fields: Input; waiting?: Field; lead?: boolean };
type ResponseBody = { reply: string; error?: string; duplicate?: boolean; id?: string; due?: number; alertOwner?: boolean; customer?: Customer };
export type Log = { id: string; type: Channel; phone: string; intent: Intent; inputText: string; result: string; status: "SUCCESS" | "FAILED" | "NOT_SENT"; createdAt: number; eventId?: string; memory?: Memory; code: number };
export type Ledger = {
  settings?: { route1Name?: string; route2Name?: string };
  customers: Customer[]; entries: unknown[]; payments: unknown[]; supplyPauses: Pause[];
  feedbacks?: Feedback[]; referrals?: Lead[]; agentLogs?: Log[];
};
export type Context = { now: number; id: string; routes: string[]; routeNames?: string[]; eventId?: string; suggestedIntent?: Intent };
// A caller's number can be faked, so a call never reveals money and pauses only briefly.
const CALL_PAUSE_DAYS = 31;
export const MESSAGES_PER_HOUR = 30;
const actions: Partial<Record<Channel, Intent>> = {
  "pause-order": "PAUSE", feedback: "FEEDBACK", referral: "REFERRAL", "new-order": "NEW_ORDER",
};
const clean = (value: unknown) => typeof value === "string" ? value.trim() : "";
const number = (v: unknown) => typeof v === "number" || /^\d+(?:\.\d+)?$/.test(clean(v)) ? Number(v) : NaN;
const prompts: Record<Field, [string, string]> = {
  name: ["Your name, please?", "Mee peru cheppandi."],
  phone: ["Please confirm your 10-digit phone number.", "Mee 10 digit phone number confirm cheyandi."],
  address: ["What is your delivery address or area?", "Mee address leda area cheppandi."],
  routeId: ["Which delivery route?", "Mee delivery route enti andi?"],
  quantity: ["How much milk per day?", "Roju entha paalu kavali andi?"],
  unit: ["Is that in L or ml?", "L aa, ml aa andi?"],
  friendName: ["What is your friend's name?", "Mee friend peru cheppandi."],
  friendPhone: ["What is their 10-digit phone number?", "Mee friend phone number cheppandi."],
  area: ["Which area or village?", "Area leda village cheppandi."],
  rating: ["How was the milk? Rate 1–5 and add a comment.", "Paalu ela undi andi? 1–5 rating, comment cheppandi."],
  date: ["Which date should we pause?", "Eppudu pause cheyali andi?"],
};

function normalizedUnit(value: unknown) {
  const unit = clean(value).toLowerCase();
  return /^(l|litres?|liters?|ltr|లీటర్)$/.test(unit) ? "L" : unit === "ml" ? "ml" : "";
}

// Clone only the collections this action can append to. The caller owns persistence.
export function buildReply(previous: Ledger, channel: Channel, body: Input, ctx: Context) {
  const data = { ...previous, customers: [...previous.customers], supplyPauses: [...previous.supplyPauses],
    feedbacks: [...(previous.feedbacks || [])], referrals: [...(previous.referrals || [])], agentLogs: [...(previous.agentLogs || [])] };
  const phone = phoneNumber(body.phone ?? body.fromPhone);
  // Long runs of spaces would make the pattern matching below very slow.
  const text = clean(body.text ?? body.inputText ?? body.comment ?? body.message).slice(0, 1001).replace(/\s+/g, " ");
  const today = istDate(ctx.now);
  const chat = !actions[channel];
  const last = chat && phone ? data.agentLogs.slice().reverse().find(log => log.phone === phone && log.type === channel &&
    ctx.now - log.createdAt < 30 * 60000) : undefined;
  const prior = last?.memory;
  const declined = prior?.intent === "REFERRAL" && /^(no|no thanks|ledu|no andi|vaddu|vaddu andi)[.!]?$/i.test(text);
  const scoreOnly = /^([1-5])(?:\s*[,!.-]?\s+.*)?$/.test(text) && !parseDateFromText(text, today) && !/\d\s*(?:min|hour|litre|ml|ltr|days?|kg)/i.test(text);
  const detected = declined ? "REFERRAL" : detectIntent(text);
  const local = tanglish(text) || !!prior?.local || (!text && !chat) || /^\d$/.test(text);
  const say = (en: string, te: string) => formatReply(local, en, te);
  const pending = prior?.intent !== "UNKNOWN" ? prior?.intent : undefined;
  const intent = actions[channel] ?? (detected !== "UNKNOWN" ? detected :
    pending ?? (scoreOnly ? "FEEDBACK" : ctx.suggestedIntent ?? "UNKNOWN"));
  const continuing = prior && (prior.intent === intent || prior.intent === "UNKNOWN");
  const memory: Memory = { local, intent, fields: continuing ? { ...prior.fields } : {}, lead: continuing ? prior.lead : undefined };
  const fields = memory.fields;
  const waiting = continuing ? prior.waiting : undefined;
  const finish = (result: ResponseBody, code = 200, keep = false) => {
    const log: Log = { id: ctx.id, type: channel, phone, intent, inputText: (text || JSON.stringify(body, ["phone", "date", "startDate", "endDate", "rating", "name", "friendName", "area", "quantity", "unit", "routeId"])).slice(0, 500), result: result.reply,
      status: code === 200 ? "SUCCESS" : "FAILED", createdAt: ctx.now, code, eventId: ctx.eventId,
      memory: keep && chat ? memory : undefined };
    // Only the latest message needs the conversation so far. Keep the rest small,
    // so messages can never use up the space the ledger itself needs.
    if (log.memory) for (const [field, value] of Object.entries(fields)) if (typeof value === "string") fields[field] = value.slice(0, 200);
    data.agentLogs = data.agentLogs.map(row => row.memory && row.phone === phone && row.type === channel ? { ...row, memory: undefined } : row);
    data.agentLogs.push(log);
    return { data, code, result: { ...result, intent }, log };
  };
  const fail = (error: string, code = 400, retry = false) => finish({ error, reply: error }, code, retry);
  function ask(field: Field, extra = "") {
    memory.waiting = field;
    const reply = say(...prompts[field]) + extra;
    return chat ? finish({ reply }, 200, true) : fail(reply);
  }
  if (!phone) return fail("Enter a valid 10-digit phone number.");
  if (text.length > 1000 || (chat && !text)) return fail("Send a text message of 1–1000 characters.");
  if (chat && /^(cancel|reset|restart|cancel cheyandi)$/i.test(text)) return finish({ reply: say("Request cancelled.", "Sare andi, cancel chesanu.") });
  if (chat && (declined || negated(text))) {
    return finish({ reply: say("Okay, no changes made.", "Sare andi, emi marchaledu.") });
  }
  const customer = findCustomerByPhone(data, phone);
  if (customer === null) return fail(say("Several accounts use this number. Please contact the farm.", "Ee number ki multiple accounts unnayi. Farm ki call cheyandi."));
  const parsed = parseDateFromText(text, today);
  // An optional model can start a clarification, never authorize a mutation.
  if (ctx.suggestedIntent && detected === "UNKNOWN" && !pending && !scoreOnly && intent !== "UNKNOWN") {
    if (intent === "PAUSE") return ask("date");
    if (intent === "NEW_ORDER") return ask("name");
    if (intent === "REFERRAL") return ask("friendName");
    return ask("rating");
  }
  if (intent === "UNKNOWN") {
    if (parsed) Object.assign(fields, parsed);
    return finish({ reply: say("Sorry, should I pause milk, take feedback or start a new order?", "Sorry andi, ardham kaledu. Pause cheyala? Feedback ivvala?") }, 200, true);
  }

  const closeLeads = (friendPhone: string, status: string) => {
    data.referrals = data.referrals.map(row => row.status === "NEW_LEAD" && phoneNumber(row.friendPhone) === friendPhone ? { ...row, status } : row);
  };
  function lead(friendName: string, friendPhone: string, area: string, self: boolean, order?: Order) {
    const index = data.referrals.findIndex(row => phoneNumber(row.friendPhone) === friendPhone);
    const old = data.referrals[index];
    if (old) {
      // Do not overwrite another caller's contact details or attribution.
      if (old.fromPhone === phone) data.referrals[index] = { ...old, status: "NEW_LEAD", ...(order ? { friendName, area, order } : {}) };
      // Somebody else referred this person. Their own order still has to reach the farm.
      else if (order) data.referrals[index] = { ...old, status: "NEW_LEAD", friendName, area, order };
    } else {
      data.referrals.push({ id: ctx.id, fromPhone: phone, fromCustomerId: customer?.id || null,
        friendName, friendPhone, area, status: "NEW_LEAD", date: today, createdAt: ctx.now, ...(order ? { order } : {}) });
    }
    if (order) return finish({ id: ctx.id, reply: say(`Thank you! We noted ${order.defaultQty}${order.defaultUnit} daily. The farm will confirm before the first delivery.`,
      `Thank you andi! Roju ${order.defaultQty}${order.defaultUnit} note chesanu. Farm confirm chesaka delivery start avutundi.`) });
    return finish({ duplicate: !!old, reply: self ? say("Thanks, the farm will follow up. No delivery was changed.", "Details note chesanu andi. Delivery change cheyaledu.") :
      say("Thank you! We'll call your friend about milk delivery.", "Super andi! Mee friend ki nenu call chesi paalu start chestanu. Thank you!") });
  }

  // Staff closing a lead on the dashboard.
  if (!chat && intent === "REFERRAL" && body.close === true) {
    closeLeads(phone, "CLOSED");
    return finish({ reply: "Lead closed." });
  }

  if (!customer && intent !== "NEW_ORDER") {
    const missing = say("I couldn't find this number. Please share your name and address.", "Ee number dorakaledu andi. Mee peru, address cheppandi.");
    if (!chat) {
      const name = clean(body.name), address = clean(body.address ?? body.area);
      if (name && address) return lead(name, phone, address, true);
      return fail(missing, 404);
    }
    if (!memory.lead) {
      memory.lead = true;
      memory.waiting = "name";
      return finish({ reply: missing }, 200, true);
    }
    if (waiting === "name") {
      const [name, ...address] = text.split(/,\s*/);
      fields.name = name;
      fields.address = address.join(", ");
    } else fields.address = text;
    if (!clean(fields.name)) return ask("name");
    if (!clean(fields.address)) return ask("address");
    return lead(clean(fields.name), phone, clean(fields.address), true);
  }

  if (intent === "PAUSE" && customer) {
    if (parsed) Object.assign(fields, parsed);
    const dates = !chat && typeof body.date === "string" ? parseDateFromText(body.date, today) : parsed;
    const startDate = clean(chat ? fields.startDate : body.startDate ?? dates?.startDate);
    const endDate = clean(chat ? fields.endDate : body.endDate ?? (body.startDate ? startDate : dates?.endDate));
    if (!startDate || !core.validDate(startDate) || !core.validDate(endDate) || endDate < startDate || startDate < today || endDate === "9999-12-31") {
      delete fields.startDate; delete fields.endDate;
      if (chat) return ask("date", say(" Use today or a valid future date.", " Ivala leda future date cheppandi."));
      return fail("Choose valid dates from today onwards, with the end on or after the start.");
    }
    if (channel === "call" && addDays(startDate, CALL_PAUSE_DAYS) <= endDate) {
      return fail(say("For a long pause please message us on WhatsApp or call the farm.", "Ekkuva rojulu pause ki WhatsApp lo message cheyandi, leda farm ki call cheyandi."));
    }
    const overlap = data.supplyPauses.find(p => p.customerId === customer.id && p.startDate <= endDate && p.endDate >= startDate);
    if (overlap) {
      if (overlap.startDate <= startDate && overlap.endDate >= endDate) return finish({ duplicate: true,
        reply: say("Milk is already paused for those dates.", "Aa dates ki already pause undi andi.") });
      return fail(say("Those dates overlap an existing pause. Please choose different dates.", "Aa dates lo pause undi andi. Vere dates cheppandi."));
    }
    core.addSupplyPause(data, { customerId: customer.id, startDate, endDate, notes: clean(body.notes || text).slice(0, 500) }, ctx.id, ctx.now);
    let resume = addDays(endDate, 1);
    for (const pause of core.supplyPauseRecords(data, customer.id)) {
      if (pause.startDate <= resume && pause.endDate >= resume) resume = addDays(pause.endDate, 1);
    }
    const range = shortDate(startDate) + (startDate === endDate ? "" : " to " + shortDate(endDate));
    const resumeLabel = resume.slice(0, 7) === endDate.slice(0, 7) ? shortDate(resume).split(" ")[0] : shortDate(resume);
    return finish({ id: ctx.id, reply: say(`Milk paused for ${range}. Delivery resumes ${shortDate(resume)}. Correct?`,
      `Okay andi, ${range} pause chesanu. ${resumeLabel} nunchi malli vastundi. Correct na?`) });
  }
  if (intent === "FEEDBACK" && customer) {
    const score = text.match(/(?:^|\s)(\d+)(?:\/5|\s*stars?)?(?!\s*(?:min|hour|day|litre|ml|ltr|kg))(?=[\s,.!]|$)/i);
    if ((chat && !score) || (!chat && body.rating === undefined)) {
      fields.comment = /^(feedback|rating)$/i.test(text) ? "" : text;
      return ask("rating");
    }
    const rating = number(chat ? score?.[1] : body.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5 || (chat && /\d\.\d/.test(text))) {
      return chat ? ask("rating") : fail("Rating must be a whole number from 1 to 5.");
    }
    const comment = chat ? [clean(fields.comment), text.replace(score![0], " ").trim()].filter(Boolean).join(" ") : clean(body.comment);
    const complaint = rating <= 3;
    data.feedbacks.push({ id: ctx.id, customerId: customer.id, phone, rating, comment, date: today,
      status: complaint ? "COMPLAINT" : "HAPPY", createdAt: ctx.now });
    if (complaint) return finish({ id: ctx.id, alertOwner: true, reply: say("I'm sorry. I've noted your feedback and alerted the farm.",
      "Chala sorry andi, repu nunchi 30 mins mundu vastundi. Mee feedback note chesukunnanu.") });
    memory.intent = "REFERRAL";
    memory.fields = {};
    memory.waiting = "friendName";
    return finish({ id: ctx.id, reply: say("Thank you! Would a friend like milk too? Please share their name or say no.",
      "Thank you andi! Mee friend ki paalu kavala? Peru cheppandi, lekapothe no anandi.") }, 200, true);
  }

  if (intent === "REFERRAL" && customer) {
    if (chat && /^(yes|yes andi|ok|avunu)$/i.test(text)) return ask("friendName");
    if (chat) {
      const contact = text.match(/(?<!\d)(?:\+?91[ -]?)?\d{5}[ -]?\d{5}\b/)?.[0];
      if (contact) {
        fields.friendPhone = contact;
        const [before, after] = text.split(contact);
        const name = before.replace(/^.*?\b(?:friend|refer)\s*/i, "").replace(/[, ]+$/, "").trim();
        if (name && !/\b(ki|kuda|milk|paalu|wants)\b/i.test(name)) fields.friendName = name;
        if (after.trim()) fields.area = after.replace(/^[, ]+/, "").trim();
      } else if (waiting && detected === "UNKNOWN") fields[waiting] = text;
      else {
        const named = text.match(/friend(?:'s name is| named)?\s+([\p{L}]+)(?:\s+ki|$)/iu);
        if (named && !/^(ki|kuda|wants|needs)$/i.test(named[1])) fields.friendName = named[1];
      }
    } else Object.assign(fields, { friendName: body.friendName, friendPhone: body.friendPhone, area: body.area ?? body.village });
    const friendPhone = phoneNumber(fields.friendPhone);
    if (!clean(fields.friendName)) return ask("friendName");
    if (!friendPhone || friendPhone === phone) return ask("friendPhone");
    if (!clean(fields.area)) return ask("area");
    return lead(clean(fields.friendName), friendPhone, clean(fields.area), false);
  }

  if (intent === "CHECK_DUE" && customer) {
    if (channel === "call") return finish({ reply: say("For your privacy, balances are not told on a call. Please ask on WhatsApp from this number.",
      "Privacy kosam call lo balance cheppalemu andi. Ee number nunchi WhatsApp lo adagandi.") });
    if (/\b\d{4}-\d{1,2}\b/.test(text) && !/\b[1-9]\d{3}-(?:0[1-9]|1[0-2])\b/.test(text)) return fail("Choose a valid billing month (YYYY-MM).");
    const month = text.match(/\b\d{4}-(?:0[1-9]|1[0-2])\b/)?.[0] || today.slice(0, 7);
    const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
    const { due } = core.periodSummary(data, customer.id, month + "-01", end);
    return finish({ due, reply: say(`Your balance due for ${month} is ₹${due}.`, `${month} ki mee baaki ₹${due} andi.`) });
  }

  if (customer && !chat) closeLeads(phone, "CUSTOMER");
  if (customer) return finish({ duplicate: true, ...(chat ? {} : { customer }),
    reply: say("This number is already registered.", "Ee number already register ayyindi andi.") });
  if (chat) {
    const qty = text.match(/(-?\d+(?:\.\d+)?)\s*(litres?|liters?|ltr|ml|l|లీటర్)(?![a-z])/i);
    if (qty) { fields.quantity = qty[1]; fields.unit = qty[2]; }
    if (waiting && detected === "UNKNOWN" && !(qty && (waiting === "quantity" || waiting === "unit"))) fields[waiting] = text;
    const area = text.match(/,\s*([^,]+?)\s+lo\s*$/i);
    if (area) fields.address = area[1];
    const name = text.match(/(?:my name is|naa peru)\s+([^,]+)/i);
    if (name) fields.name = name[1];
  } else Object.assign(fields, { name: body.name, phone, address: body.address ?? body.area,
    routeId: body.routeId ?? body.route, quantity: body.quantity ?? body.defaultQty, unit: body.unit ?? body.defaultUnit });
  if (!clean(fields.name)) return ask("name");
  if (phoneNumber(fields.phone) !== phone) return ask("phone");
  if (!clean(fields.address)) return ask("address");
  const routeInput = clean(fields.routeId);
  const labels = ctx.routeNames ?? ctx.routes;
  const position = chat ? routeInput.match(/^(?:route\s*)?(\d+)$/i)?.[1] : undefined;
  const named = labels.findIndex(label => label.toLowerCase() === routeInput.toLowerCase());
  const routeId = ctx.routes.includes(routeInput) ? routeInput : ctx.routes[position ? Number(position) - 1 : named];
  if (!routeId) return ask("routeId", " " + labels.map((label, i) => (i + 1) + ". " + label).join(" / "));
  const defaultQty = number(fields.quantity);
  if (!Number.isFinite(defaultQty) || defaultQty <= 0) return ask("quantity");
  const defaultUnit = normalizedUnit(fields.unit);
  if (!defaultUnit) return ask("unit");
  // A message can come from anyone. Staff turn the request into a customer.
  if (chat) return lead(clean(fields.name).slice(0, 200), phone, clean(fields.address).slice(0, 1000), true, { routeId, defaultQty, defaultUnit });
  closeLeads(phone, "CUSTOMER");
  const added = core.saveCustomer(data, { name: clean(fields.name), phone, address: clean(fields.address),
    routeId, defaultQty, defaultUnit }, null, ctx.id, today);
  return finish({ id: ctx.id, customer: added, reply: `${added.name} added with ${defaultQty}${defaultUnit} daily.` });
}
