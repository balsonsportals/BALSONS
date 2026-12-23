/* BALSONS Enterprise Command Portal v2027 — CORS-Safe Sync Client & Offline Queue (Phase 1)
 * Fixes v3.0 blind `no-cors` JSON POST bug: uses `text/plain;charset=utf-8` so Apps Script
 * JSON responses, HTTP failures, and auth denials are parsed honestly.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./config.js'), require('./storage.js'));
  } else {
    root.BHLS = root.BHLS || {};
    root.BHLS.sync = factory(root.BHLS.config, root.BHLS.storage);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (cfg, storageMod) {
  'use strict';

  function createSyncClient(opts) {
    opts = opts || {};
    var store = opts.store || storageMod;
    var fetchFn = opts.fetchFn || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    var isOnlineFn = opts.isOnlineFn || function () {
      return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
    };
    var timeoutMs = opts.timeoutMs || 15000;
    var maxAttempts = opts.maxAttempts || 5;
    var isFlushing = false;

    function getQueue() {
      var q = store.get(cfg.STORAGE_KEYS.queue, []);
      return Array.isArray(q) ? q : [];
    }

    function setQueue(q) {
      store.set(cfg.STORAGE_KEYS.queue, q);
      return q.length;
    }

    function enqueue(item) {
      var q = getQueue();
      var entry = {
        id: 'Q-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
        url: String(item.url || ''),
        body: item.body || {},
        queuedAt: new Date().toISOString(),
        attempts: 0,
        lastError: ''
      };
      q.push(entry);
      setQueue(q);
      return entry;
    }

    function resolveSyncToken(options) {
      if (options && options.syncToken) return String(options.syncToken);
      var c = store.get(cfg.STORAGE_KEYS.config, {}) || {};
      var target = options && options.target;
      if (target && c.syncTokens && c.syncTokens[target]) return String(c.syncTokens[target]);
      return String(c.roleSyncToken || '');
    }

    async function getJSON(url, params, options) {
      options = options || {};
      var targetUrl = String(url || '').trim();
      if (!targetUrl) return { ok: false, unconfigured: true, error: 'Web App URL is not configured yet.' };
      if (!isOnlineFn() || !fetchFn) return { ok: false, offline: true, error: 'Offline — try again when connected.' };
      var session = store.get(cfg.STORAGE_KEYS.session, {}) || {};
      var q = Object.assign({}, params || {});
      if (options.includeAuth !== false) {
        if (session.serverToken && !q.token) q.token = session.serverToken;
        var st = resolveSyncToken(options);
        if (st && !q.syncToken) q.syncToken = st;
      }
      var qs = Object.keys(q).map(function (k) {
        return encodeURIComponent(k) + '=' + encodeURIComponent(String(q[k]));
      }).join('&');
      var full = targetUrl + (targetUrl.indexOf('?') === -1 ? '?' : '&') + qs;
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs) : null;
      try {
        var res = await fetchFn(full, { method: 'GET', signal: ctrl ? ctrl.signal : undefined });
        if (timer) clearTimeout(timer);
        if (!res.ok) {
          var eb = null;
          try { eb = await res.json(); } catch (e) {}
          return { ok: false, status: res.status, error: (eb && eb.error) || ('Server returned HTTP ' + res.status) };
        }
        return await res.json();
      } catch (err) {
        if (timer) clearTimeout(timer);
        return { ok: false, offline: true, error: String((err && err.name === 'AbortError') ? 'Request timed out' : ((err && err.message) || err)) };
      }
    }

    async function postJSON(url, payload, options) {
      options = options || {};
      var queueIfOffline = !!options.queueIfOffline;
      var targetUrl = String(url || '').trim();
      if (!targetUrl) {
        return { ok: false, unconfigured: true, error: 'Web App URL is not configured yet.' };
      }

      var session = store.get(cfg.STORAGE_KEYS.session, {}) || {};
      var syncTok = resolveSyncToken(options);
      var body = Object.assign({}, payload, {
        token: payload.token !== undefined ? payload.token : (session.serverToken || ''),
        syncToken: payload.syncToken !== undefined ? payload.syncToken : syncTok,
        actorUsername: session.username || ''
      });

      if (!isOnlineFn() || !fetchFn) {
        if (queueIfOffline) {
          var queued = enqueue({ url: targetUrl, body: body });
          return { ok: false, offline: true, queued: true, queueId: queued.id };
        }
        return { ok: false, offline: true, queued: false, error: 'Offline — try again when connected.' };
      }

      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs) : null;
      try {
        var res = await fetchFn(targetUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // Avoids GAS CORS preflight
          body: JSON.stringify(body),
          signal: ctrl ? ctrl.signal : undefined
        });
        if (timer) clearTimeout(timer);
        if (!res.ok) {
          var errBody = null;
          try { errBody = await res.json(); } catch (e) {}
          return {
            ok: false,
            status: res.status,
            error: (errBody && errBody.error) || ('Server returned HTTP ' + res.status)
          };
        }
        var data = await res.json();
        return data;
      } catch (err) {
        if (timer) clearTimeout(timer);
        var msg = String((err && err.name === 'AbortError') ? 'Request timed out' : ((err && err.message) || err));
        if (queueIfOffline) {
          var qEntry = enqueue({ url: targetUrl, body: body });
          return { ok: false, offline: true, queued: true, queueId: qEntry.id, error: msg };
        }
        return { ok: false, offline: true, queued: false, error: msg };
      }
    }

    async function flushQueue() {
      if (isFlushing) return { sent: 0, remaining: getQueue().length, failed: 0, skipped: true };
      if (!isOnlineFn() || !fetchFn) return { sent: 0, remaining: getQueue().length, failed: 0 };
      var q = getQueue();
      if (!q.length) return { sent: 0, remaining: 0, failed: 0 };

      isFlushing = true;
      var keep = [];
      var sent = 0;
      var failed = 0;
      var deadLetter = 0;
      try {
        for (var i = 0; i < q.length; i++) {
          var item = q[i];
          if ((item.attempts || 0) >= maxAttempts) {
            item.deadLetter = true;
            keep.push(item);
            deadLetter++;
            continue;
          }
          var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
          var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs) : null;
          try {
            var res = await fetchFn(item.url, {
              method: 'POST',
              headers: { 'Content-Type': 'text/plain;charset=utf-8' },
              body: JSON.stringify(item.body),
              signal: ctrl ? ctrl.signal : undefined
            });
            if (timer) clearTimeout(timer);
            var data = res.ok ? await res.json() : { ok: false, error: 'HTTP ' + res.status };
            if (data && data.ok) {
              sent++;
            } else {
              item.attempts = (item.attempts || 0) + 1;
              item.lastError = (data && data.error) || 'Rejected by server';
              // Don't retry permanent client errors (400/403/404/415) forever
              if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
                item.attempts = maxAttempts;
                item.deadLetter = true;
                deadLetter++;
              }
              keep.push(item);
              failed++;
            }
          } catch (err) {
            if (timer) clearTimeout(timer);
            item.attempts = (item.attempts || 0) + 1;
            item.lastError = String((err && err.name === 'AbortError') ? 'Request timed out' : ((err && err.message) || err));
            keep.push(item);
            failed++;
          }
        }
        setQueue(keep);
        return { sent: sent, remaining: keep.length, failed: failed, deadLetter: deadLetter };
      } finally {
        isFlushing = false;
      }
    }

    return {
      getQueue: getQueue,
      setQueue: setQueue,
      enqueue: enqueue,
      getJSON: getJSON,
      postJSON: postJSON,
      flushQueue: flushQueue
    };
  }

  return { createSyncClient: createSyncClient };
}));
