/* BALSONS Enterprise Command Portal v2027 — Namespaced Storage Adapter (Phase 1)
 * Safe JSON persistence, quota error reporting, and full backup/restore helpers.
 * Supports injectable storage backend for zero-dependency Node.js unit testing.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./config.js'));
  } else {
    root.BHLS = root.BHLS || {};
    root.BHLS.storage = factory(root.BHLS.config);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (cfg) {
  'use strict';

  var memFallback = {};

  function resolveBackend(customBackend) {
    if (customBackend) return customBackend;
    try {
      if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
    } catch (e) {}
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(memFallback, k) ? memFallback[k] : null; },
      setItem: function (k, v) { memFallback[k] = String(v); },
      removeItem: function (k) { delete memFallback[k]; },
      key: function (i) { return Object.keys(memFallback)[i] || null; },
      get length() { return Object.keys(memFallback).length; }
    };
  }

  function createStore(customBackend) {
    var backend = resolveBackend(customBackend);

    function get(key, fallback) {
      try {
        var raw = backend.getItem(key);
        if (raw === null || raw === undefined || raw === '') return fallback;
        return JSON.parse(raw);
      } catch (e) {
        return fallback;
      }
    }

    function set(key, value) {
      try {
        var json = JSON.stringify(value);
        backend.setItem(key, json);
        return { ok: true, bytes: json.length };
      } catch (e) {
        var isQuota = e && (e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014);
        return {
          ok: false,
          quotaExceeded: !!isQuota,
          error: isQuota ? 'Browser storage full — sync photos to Drive Vault or export backup.' : String(e && e.message || e)
        };
      }
    }

    function remove(key) {
      try { backend.removeItem(key); return true; } catch (e) { return false; }
    }

    function exportAllNamespaces() {
      var snap = { version: cfg.HOSTING.version, exportedAt: new Date().toISOString(), data: {} };
      Object.keys(cfg.STORAGE_KEYS).forEach(function (name) {
        if (name === 'session') return; // Never export live device session token
        var k = cfg.STORAGE_KEYS[name];
        var val = get(k, null);
        if (val !== null) {
          if (name === 'config' && val && typeof val === 'object') {
            var safeCfg = JSON.parse(JSON.stringify(val));
            delete safeCfg.syncTokens;
            delete safeCfg.roleSyncToken;
            safeCfg.secretsOmitted = true;
            snap.data[k] = safeCfg;
          } else {
            snap.data[k] = val;
          }
        }
      });
      return snap;
    }

    function estimateUsageBytes() {
      var total = 0;
      Object.keys(cfg.STORAGE_KEYS).forEach(function (name) {
        try {
          var raw = backend.getItem(cfg.STORAGE_KEYS[name]);
          if (raw) total += raw.length * 2; // UTF-16 approximate bytes
        } catch (e) {}
      });
      return total;
    }

    // Default HR state explicitly includes lockedMonths (fixes v3.0 persistence bug)
    function defaultHRState() {
      return {
        employees: [],
        registrations: [],
        attendance: {},
        leaves: [],
        lockedMonths: {},
        payMonth: new Date().toISOString().slice(0, 7),
        epfCap15k: true
      };
    }

    function defaultAdminState() {
      return { users: [], vaultDocs: [], audit: [], lockouts: {}, dbStatus: {} };
    }

    function defaultGateState() {
      return { inward: [], outward: [], vehicles: [], visitors: [], contractors: [], challans: [] };
    }

    function defaultStoreState() {
      return { tools: [], loans: [], hseGaps: [], historyLog: [] };
    }

    function defaultBridgeState() {
      return { hr_to_gate: [], store_to_gate: [], gate_to_store: [], store_to_hr: [], updatedAt: '' };
    }

    return {
      get: get,
      set: set,
      remove: remove,
      exportAllNamespaces: exportAllNamespaces,
      estimateUsageBytes: estimateUsageBytes,
      defaults: {
        hr: defaultHRState,
        admin: defaultAdminState,
        gate: defaultGateState,
        store: defaultStoreState,
        bridge: defaultBridgeState
      }
    };
  }

  var defaultInstance = createStore();
  return Object.assign({ createStore: createStore }, defaultInstance);
}));
