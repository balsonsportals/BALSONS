/* BALSONS Enterprise Command Portal v2027 — Safe Service Worker Registration (Phase 8)
 * Registers ./sw.js only on secure origins (HTTPS / localhost), avoiding errors on file:// preview.
 */
(function (root) {
  'use strict';
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  var proto = String((root.location && root.location.protocol) || '');
  var host = String((root.location && root.location.hostname) || '');
  var secure = proto === 'https:' || host === 'localhost' || host === '127.0.0.1';
  if (!secure) return;

  root.addEventListener('load', function () {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(function () {
      // Quietly ignore registration errors (e.g., private browsing restrictions)
    });
  });
})(typeof window !== 'undefined' ? window : this);
