import core from "../../public/ledger/ledger-core.js";
import { dashboardPanel } from "./panel.js";

const headers = { "Cache-Control": "private, no-store" };
const json = (body, status = 200) => Response.json(body, { status, headers });

// The caller resolves the role from its authenticated identity, not request parameters.
export async function dashboardResponse(role, query, readLedger) {
  if (role !== "admin") return json({ error: "Admin access required." }, role ? 403 : 401);
  const month = query.get("month");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || "")) return json({ error: "Choose a valid month." }, 400);
  try {
    const ledger = await readLedger();
    const all = ledger?.entries || [];
    const entries = all.filter(row => row.date.startsWith(month));
    const payments = core.paymentRecords({ payments: ledger?.payments || [] }, "all", month)
      .reduce((sum, row) => sum + Number(row.amount || 0), 0);
    const charges = entries.reduce((sum, row) => sum + Number(row.amount || 0), 0);
    const milk = entries.filter(row => row.item === "Milk").reduce((sum, row) =>
      sum + (row.unit === "ml" ? row.quantity / 1000 : row.unit === "L" ? Number(row.quantity) : 0), 0);
    const pending = all.filter(row => String(row.item).toLowerCase() === "milk" && row.bottleReturned === false);
    const names = new Map((ledger?.customers || []).map(row => [row.id, core.customerLabel(row)]));
    const latest = entries.sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0))
      .slice(0, 7).map(({ customerId, date, item, quantity, unit, notes, amount }) =>
        ({ customer: names.get(customerId) || "Unknown customer", date, item, quantity, unit, notes, amount }));
    const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    const pauses = core.supplyPauseRecords(ledger || {});
    const monthPauses = pauses.filter(p => p.startDate.slice(0, 7) <= month && p.endDate.slice(0, 7) >= month);
    const active = pauses.filter(p => p.startDate <= today && p.endDate >= today);
    const label = row => ({ ...row, customerLabel: names.get(row.customerId) || "Unknown customer" });
    const recent = (a, b) => b.createdAt - a.createdAt;
    const monthly = (ledger?.feedbacks || []).filter(row => row.date.startsWith(month)).sort(recent);
    const complaints = monthly.filter(row => row.status === "COMPLAINT").length;
    const referrals = (ledger?.referrals || []).filter(row => row.status === "NEW_LEAD").sort(recent);
    const agentLogs = [...(ledger?.agentLogs || [])].sort(recent).slice(0, 20)
      .map(({ id, type, phone, intent, inputText, result, createdAt, status }) =>
        ({ id, type, phone, intent, inputText, result, createdAt, status }));
    return json({
      today, pausesToday: active.length, pausesThisMonth: monthPauses.length, activePauses: active.map(label),
      feedbacks: monthly.slice(0, 20).map(label), feedbackCounts: { COMPLAINT: complaints, HAPPY: monthly.length - complaints },
      referrals, agentLogs,
      month, due: Math.max(0, charges - payments), payments, milk,
      activeCustomers: new Set(entries.map(row => row.customerId)).size,
      pendingBottles: pending.length, pendingCustomers: new Set(pending.map(row => row.customerId)).size,
      sampleVisible: Boolean(ledger?.sampleVisible), latest,
      ...(query.get("panel") === "1" ? { panel: dashboardPanel } : {}),
    });
  } catch (error) {
    console.error("Dashboard read failed", error);
    return json({ error: "The dashboard is temporarily unavailable." }, 503);
  }
}
