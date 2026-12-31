// Static markup only; never interpolate ledger data or user input into this template.
export const dashboardPanel = `
<div class="page-head">
  <div><p class="eyebrow">OVERVIEW</p><h2 id="dashboardGreeting">Good day</h2><p class="muted">Record deliveries quickly. Approved logins share the same online ledger.</p></div>
  <div class="dashboard-head-actions">
    <label class="dashboard-month-control"><span>Dashboard month</span><input id="dashboardMonth" type="month" aria-label="Dashboard month"></label>
    <button class="btn primary" type="button" data-go="ledger">+ Add deliveries</button>
  </div>
</div>
<div class="sample-banner" id="sampleBanner"><div><strong>Sample customer added:</strong> Muni, September 2026, 100 L at ₹80/L.</div><button class="text-btn" type="button" data-action="dismiss-sample">Got it</button></div>
<div class="metric-grid">
  <article class="metric-card accent"><p>Amount due</p><strong id="metricDue">₹0</strong><span id="metricMonth">This month</span></article>
  <article class="metric-card"><p>Milk supplied</p><strong id="metricMilk">0 L</strong><span data-dashboard-period>This month</span></article>
  <article class="metric-card"><p>Active customers</p><strong id="metricCustomers">0</strong><span id="metricCustomersPeriod">With entries this month</span></article>
  <article class="metric-card"><p>Payments applied</p><strong id="metricPayments">₹0</strong><span data-dashboard-period>This month</span></article>
</div>
<button class="bottle-summary" id="bottleSummary" type="button" data-action="view-pending-bottles"><span><strong id="dashboardPendingBottles">0 bottles pending</strong><small id="dashboardBottleHelp">All delivered bottles have been returned.</small></span><b>View bottle returns</b></button>
<section class="agent-grid" aria-label="Customer requests">
  <article class="panel">
    <div class="panel-head"><h3>Today’s pauses</h3><strong class="tag" id="pauseTotal"></strong></div>
    <p class="muted" id="pausePeriod"></p>
    <div class="agent-list" id="todayPauses"></div>
  </article>
  <article class="panel">
    <div class="panel-head"><h3>New feedback</h3><strong class="tag" id="feedbackTotal"></strong></div>
    <p class="muted" id="feedbackPeriod" role="status"></p>
    <div class="agent-list" id="feedbackList"></div>
  </article>
  <article class="panel">
    <div class="panel-head"><h3>New orders and referrals</h3><strong class="tag" id="leadTotal"></strong></div>
    <p class="muted">Orders sent on WhatsApp wait here until you add them</p>
    <div class="agent-list" id="leadList"></div>
  </article>
</section>
<details class="panel agent-history">
  <summary>Recent agent activity</summary>
  <div class="agent-list" id="agentLogList"></div>
</details>
<div class="two-column">
  <section class="panel">
    <div class="panel-head"><div><p class="eyebrow">QUICK ENTRY</p><h3>Add several days at once</h3></div><span class="tag">Fastest</span></div>
    <form id="quickBulkForm" class="form-grid compact">
      <label class="span-2">Customer<select name="customerId" required data-customer-select></select></label>
      <label>From<input name="startDate" type="date" required></label><label>To<input name="endDate" type="date" required></label>
      <label>Item<select name="item"><option>Milk</option><option>Curd</option><option>Paneer</option><option>Ghee</option><option>Other</option></select></label>
      <label>Schedule<select name="schedule"><option value="daily">Every day</option><option value="alternate">Alternate days</option><option value="specific">Chosen day numbers</option></select></label>
      <label>Quantity<input name="quantity" type="number" min="0" step="0.05" value="1" required></label>
      <label>Unit<select name="unit"><option value="L">litres</option><option value="ml">ml</option><option value="pack">pack/item</option><option>kg</option><option>g</option></select></label>
      <label>Rate (₹)<input name="rate" type="number" min="0" step="0.01" value="80" required></label>
      <label>Chosen days<input name="specificDays" inputmode="numeric" placeholder="1, 3, 7, 10"></label>
      <label class="span-2">Note<input name="notes" placeholder="Morning milk, curd cup, etc."></label>
      <div class="span-2 form-actions"><button class="btn primary wide" type="submit">Add all matching days</button></div>
    </form>
  </section>
  <section class="panel">
    <div class="panel-head"><div><p class="eyebrow">SELECTED MONTH</p><h3 id="dashboardEntriesTitle">Latest entries</h3></div><button class="text-btn" type="button" data-action="view-dashboard-ledger">View ledger</button></div>
    <div id="recentEntries" class="activity-list"></div>
  </section>
</div>
`;
