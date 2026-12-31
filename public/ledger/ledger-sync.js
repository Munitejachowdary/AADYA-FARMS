// Turns ledger edits into small per-record changes and merges them safely.
// The browser and the server both use this file, so they always agree on the rules.
//
// A change is { collection, id, before, after }:
//   add    -> before is null
//   edit   -> before is the copy this device started from
//   delete -> after is null
(function (root) {
  'use strict';
  const ROWS = ['customers', 'entries', 'payments', 'supplyPauses', 'farmers', 'farmerCollections', 'farmerPayments'];
  const MAPS = ['settings', 'invoiceNumbers'];
  const PUBLIC = [...ROWS, ...MAPS];
  // Written by the customer agent only. Never sent to or accepted from a browser.
  const PRIVATE = ['feedbacks', 'referrals', 'agentLogs'];
  const PARENTS = {
    entries: ['customers', 'customerId'], payments: ['customers', 'customerId'], supplyPauses: ['customers', 'customerId'],
    farmerCollections: ['farmers', 'farmerId'], farmerPayments: ['farmers', 'farmerId'],
  };
  const isMap = collection => MAPS.includes(collection);
  const changeKey = change => change.collection + '\n' + change.id;

  function stable(value) {
    if (Array.isArray(value)) return value.map(stable);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  function same(left, right) {
    const a = JSON.stringify(left ?? null), b = JSON.stringify(right ?? null);
    return a === b || (a.length === b.length && JSON.stringify(stable(left)) === JSON.stringify(stable(right)));
  }

  function emptyLedger() {
    const ledger = {};
    for (const key of ROWS) ledger[key] = [];
    for (const key of MAPS) ledger[key] = {};
    return ledger;
  }

  // Every record needs its own ID. Older data can hold duplicates or blanks, so
  // give those a new ID and keep the record. Returns a note for each repair.
  function repairIds(ledger) {
    const repairs = [];
    for (const key of ROWS.concat(PRIVATE)) {
      if (!Array.isArray(ledger[key])) {
        if (ROWS.includes(key)) ledger[key] = [];
        continue;
      }
      const seen = new Set();
      ledger[key] = ledger[key].filter(row => row && typeof row === 'object').map((row, index) => {
        const original = row.id === undefined || row.id === null ? '' : String(row.id);
        let id = original || 'legacy-' + key + '-' + index;
        for (let copy = 2; seen.has(id); copy++) id = (original || 'legacy-' + key + '-' + index) + '.' + copy;
        seen.add(id);
        if (row.id === id) return row;
        repairs.push(key + ': ' + (original || '(blank)') + ' -> ' + id);
        return { ...row, id };
      });
    }
    for (const key of MAPS) if (!ledger[key] || typeof ledger[key] !== 'object') ledger[key] = {};
    return repairs;
  }

  // "sampleVisible" is stored beside the settings but travels as one of them.
  const mapHome = (ledger, collection, id) => collection === 'settings' && id === 'sampleVisible' ? ledger : ledger[collection];
  function mapValue(ledger, collection, id) {
    const home = mapHome(ledger, collection, id);
    return home && Object.hasOwn(home, id) ? home[id] ?? null : null;
  }

  // Reads and writes records by ID, then puts the changed lists back in order.
  function editor(ledger) {
    const indexes = {}, dirty = new Set();
    const index = collection => indexes[collection] ||= new Map((ledger[collection] || []).map(row => [row.id, row]));
    return {
      get: (collection, id) => isMap(collection) ? mapValue(ledger, collection, id) : index(collection).get(id) ?? null,
      set(collection, id, value) {
        if (isMap(collection)) {
          ledger[collection] ||= {};
          const home = mapHome(ledger, collection, id);
          if (value === null) delete home[id]; else home[id] = value;
          return;
        }
        if (value === null) index(collection).delete(id); else index(collection).set(id, value);
        dirty.add(collection);
      },
      rows: collection => index(collection).values(),
      finish() { for (const collection of dirty) ledger[collection] = [...indexes[collection].values()]; },
    };
  }

  // Deleting a customer or farmer also removes everything recorded against them.
  function removeChildren(edit, parent, id) {
    const removed = [];
    for (const [collection, [owner, field]] of Object.entries(PARENTS)) {
      if (owner !== parent) continue;
      for (const row of [...edit.rows(collection)]) {
        if (row[field] !== id) continue;
        edit.set(collection, row.id, null);
        removed.push({ collection, id: row.id, before: row, after: null });
      }
    }
    return removed;
  }

  // List what changed between two copies of the ledger. Settings that merely show
  // their built-in default are not changes.
  function diff(base, next, { defaults = {}, collections = PUBLIC } = {}) {
    const changes = [], removedParents = { customers: new Set(), farmers: new Set() };
    for (const collection of collections) {
      if (isMap(collection)) {
        const ids = new Set([...Object.keys(base[collection] || {}), ...Object.keys(next[collection] || {})]);
        if (collection === 'settings') ids.add('sampleVisible');
        for (const id of ids) {
          const before = mapValue(base, collection, id), after = mapValue(next, collection, id);
          const shown = before ?? mapValue(defaults, collection, id);
          if (!same(shown, after)) changes.push({ collection, id, before, after });
        }
        continue;
      }
      const old = new Map((base[collection] || []).map(row => [row.id, row]));
      for (const row of next[collection] || []) {
        const before = old.get(row.id) ?? null;
        old.delete(row.id);
        if (!same(before, row)) changes.push({ collection, id: row.id, before, after: row });
      }
      const [owner, field] = PARENTS[collection] || [];
      for (const [id, before] of old) {
        if (removedParents[collection]) removedParents[collection].add(id);
        if (owner && removedParents[owner].has(before[field])) continue; // Removed together with its owner.
        changes.push({ collection, id, before, after: null });
      }
    }
    // Compare against fixed copies, not live objects the screen may keep editing.
    return JSON.parse(JSON.stringify(changes));
  }

  const visit = row => row.customerId + '\n' + row.date;
  const deliversMilk = row => row.rideDelivery || String(row.item).toLowerCase() === 'milk';

  // Merge changes into the ledger. If somebody else changed the same record first,
  // their version stays and the change is returned in "rejected".
  // check(change, current) may return a reason to refuse. removed(change) says
  // whether that ID existed before and was deleted.
  function apply(ledger, changes, { check, removed } = {}) {
    const edit = editor(ledger), accepted = [], rejected = [];
    let visits;
    if (changes.some(change => change.collection === 'entries' && change.after?.rideDelivery)) {
      visits = new Map();
      for (const row of edit.rows('entries')) {
        if (deliversMilk(row)) visits.set(visit(row), [...(visits.get(visit(row)) || []), Number(row.createdAt) || 0]);
      }
    }
    for (const change of changes) {
      const { collection, id } = change, before = change.before ?? null, after = change.after ?? null;
      const current = edit.get(collection, id);
      if (same(current, after)) continue; // Already saved, for example when a save is repeated.
      const parent = PARENTS[collection];
      let reason = check?.({ collection, id, before, after }, current) || null;
      if (!reason && !same(current, before)) reason = current === null ? 'deleted' : 'changed';
      if (!reason && before === null && removed?.(change)) reason = 'deleted';
      if (!reason && parent && current === null && !edit.get(parent[0], after[parent[1]])) reason = 'owner-deleted';
      // The ride screen allows one visit per customer per day. Two phones on the
      // same route must not bill it twice. Products from one tap share a moment.
      if (!reason && visits && current === null && after?.rideDelivery &&
          (visits.get(visit(after)) || []).some(time => Math.abs(time - (Number(after.createdAt) || 0)) > 1000)) reason = 'already-delivered';
      if (reason) {
        rejected.push({ collection, id, reason, current, after });
        continue;
      }
      edit.set(collection, id, after);
      accepted.push({ collection, id, before: current, after });
      if (after === null && (collection === 'customers' || collection === 'farmers')) accepted.push(...removeChildren(edit, collection, id));
    }
    edit.finish();
    return { accepted, rejected };
  }

  // Copy values that the server has already confirmed.
  function patch(ledger, changes) {
    const edit = editor(ledger);
    for (const { collection, id, after = null } of changes) {
      edit.set(collection, id, after);
      if (after === null && (collection === 'customers' || collection === 'farmers')) removeChildren(edit, collection, id);
    }
    edit.finish();
  }

  // Send long offline sessions in parts. Operators may delete one record of a kind per save.
  function nextBatch(changes, admin, limit = 400) {
    const batch = [], deleted = new Set();
    let size = 0;
    for (const change of changes) {
      if (!admin && change.after === null) {
        if (deleted.has(change.collection)) continue;
        deleted.add(change.collection);
      }
      size += JSON.stringify(change).length;
      if (batch.length && (batch.length >= limit || size > 1500000)) break;
      batch.push(change);
    }
    return batch;
  }

  const api = { ROWS, MAPS, PUBLIC, PRIVATE, PARENTS, isMap, changeKey, same, emptyLedger, repairIds, diff, apply, patch, nextBatch };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AadyaSync = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
