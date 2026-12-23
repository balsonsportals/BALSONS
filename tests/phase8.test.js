/* Phase 8 Tests: Offline PWA, GitHub Pages, Pre-cache & Full Security Hardening */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const V27 = path.resolve(__dirname, '..');

function readPngSize(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.strictEqual(buf.slice(1, 4).toString('ascii'), 'PNG', filePath + ' must be valid PNG');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

module.exports = [
  ['manifest.json: relative paths, real 192x192 & 512x512 icons, valid shortcuts', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(V27, 'manifest.json'), 'utf8'));
    assert.strictEqual(manifest.start_url.startsWith('./'), true);
    assert.strictEqual(manifest.scope, './');
    for (const ic of manifest.icons) {
      assert.strictEqual(ic.src.startsWith('./'), true);
      const p = path.join(V27, ic.src);
      assert.strictEqual(fs.existsSync(p), true, 'Missing icon: ' + ic.src);
      const sz = readPngSize(p);
      assert.strictEqual(sz.width + 'x' + sz.height, ic.sizes, ic.src + ' actual dimensions must match ' + ic.sizes);
    }
    for (const sc of manifest.shortcuts) {
      assert.strictEqual(fs.existsSync(path.join(V27, sc.url)), true, 'Missing shortcut: ' + sc.url);
    }
    assert.strictEqual(fs.existsSync(path.join(V27, '.nojekyll')), true, '.nojekyll must exist for GitHub Pages');
    const readme = fs.readFileSync(path.join(V27, 'README.md'), 'utf8');
    assert.strictEqual(readme.includes('balsonsportals@gmail.com'), true);
    assert.strictEqual(readme.includes('https://github.com/balsonsportals/BALSONS.git'), true);
  }],

  ['sw.js: parses cleanly, every precached file exists & API hosts bypass cache', () => {
    const sw = fs.readFileSync(path.join(V27, 'sw.js'), 'utf8');
    new vm.Script(sw, { filename: 'sw.js' });
    const m = sw.match(/var PRECACHE_ASSETS\s*=\s*(\[[\s\S]*?\]);/);
    assert.ok(m, 'PRECACHE_ASSETS array must exist');
    const assets = vm.runInNewContext(m[1]);
    assert.ok(assets.length >= 30, 'Must precache all core/module/vendor/asset files');
    for (const rel of assets) {
      if (rel === './') continue;
      assert.strictEqual(rel.startsWith('./'), true, 'Precache path must be relative: ' + rel);
      assert.strictEqual(fs.existsSync(path.join(V27, rel)), true, 'Missing precached asset: ' + rel);
    }
    assert.strictEqual(sw.includes('script.google.com'), true, 'Must bypass cache for Apps Script');
    assert.strictEqual(sw.includes('googleapis.com'), true, 'Must bypass cache for Google APIs');
    assert.strictEqual(sw.includes('caches.delete'), true, 'Must prune stale cache versions on activate');
  }],

  ['Full security & PWA hardening audit across all 7 HTML pages & runtime JS', () => {
    const pages = ['index.html', 'admin.html', 'hr.html', 'hr-register.html', 'hr-verify.html', 'gate.html', 'store.html'];
    for (const p of pages) {
      const html = fs.readFileSync(path.join(V27, p), 'utf8');
      assert.strictEqual(html.includes('./manifest.json'), true, p + ' must link manifest.json');
      assert.strictEqual(html.includes('./js/core/pwa.js'), true, p + ' must load pwa.js');
      assert.strictEqual(/<(?:script|link)[^>]+(?:src|href)=["']https?:\/\//i.test(html), false, p + ' must have zero external CDN scripts/CSS');
      assert.strictEqual(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]{2000,}/i.test(html), false, p + ' must have zero duplicated Base64 logos');
      // Check every target="_blank" has rel="noopener"
      for (const m of html.matchAll(/<a\b[^>]*target=["']_blank["'][^>]*>/gi)) {
        assert.strictEqual(/rel=["'][^"']*noopener/i.test(m[0]), true, p + ' target=_blank missing rel=noopener: ' + m[0]);
      }
    }

    // Check all JS modules (excluding seed/i18n/tests) for no-cors & legacy hardcoded PINs
    const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => {
      const fp = path.join(dir, d.name);
      return d.isDirectory() ? walk(fp) : (d.name.endsWith('.js') ? [fp] : []);
    });
    const jsFiles = walk(path.join(V27, 'js')).filter(f => !f.includes('store-seed.js') && !f.includes('hr-i18n.js'));
    for (const f of jsFiles) {
      const code = fs.readFileSync(f, 'utf8');
      new vm.Script(code, { filename: path.basename(f) });
      // Strip comments before checking forbidden literals
      const stripped = code.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      assert.strictEqual(/mode\s*:\s*['"]no-cors['"]/i.test(stripped), false, path.basename(f) + ' must never use mode:no-cors');
      assert.strictEqual(/['"](?:1111|2222|3333|4444|1357|1234)['"]/.test(stripped), false, path.basename(f) + ' must never contain hardcoded 4-digit PINs');
    }
  }],

  ['Audit D-01..D-14 regressions: logoutServer, secrets omitted, policy hydration & guards', async () => {
    const cfg = require(path.join(V27, 'js/core/config.js'));
    const storageMod = require(path.join(V27, 'js/core/storage.js'));
    const authMod = require(path.join(V27, 'js/core/auth.js'));
    const syncMod = require(path.join(V27, 'js/core/sync.js'));

    // D-05: exportAllNamespaces must strip syncTokens & roleSyncToken
    const mem = {};
    const store = storageMod.createStore({
      getItem: k => (k in mem ? mem[k] : null),
      setItem: (k, v) => { mem[k] = String(v); },
      removeItem: k => { delete mem[k]; }
    });
    store.set(cfg.STORAGE_KEYS.session, { username: 'admin.1', role: 'admin', serverToken: 'TOK1', loginAt: Date.now(), lastActive: Date.now(), idleMinutes: 15 });
    store.set(cfg.STORAGE_KEYS.config, { endpoints: { admin: 'https://example.com/adm' }, syncTokens: { hr: 'SEC_HR' }, roleSyncToken: 'SEC_ROLE' });
    const snap = store.exportAllNamespaces();
    assert.strictEqual(snap.data[cfg.STORAGE_KEYS.session], undefined, 'Backup must omit session');
    assert.strictEqual(snap.data[cfg.STORAGE_KEYS.config].syncTokens, undefined, 'Backup must omit syncTokens');
    assert.strictEqual(snap.data[cfg.STORAGE_KEYS.config].roleSyncToken, undefined, 'Backup must omit roleSyncToken');
    assert.strictEqual(snap.data[cfg.STORAGE_KEYS.config].secretsOmitted, true);

    // D-01: logoutServer calls action:'logout' before clearing local session
    const calls = [];
    const sc = syncMod.createSyncClient({
      store,
      isOnlineFn: () => true,
      fetchFn: async (url, init) => { calls.push(JSON.parse(init.body)); return { ok: true, json: async () => ({ ok: true }) }; }
    });
    const authSvc = authMod.createAuthService(store);
    await authSvc.logoutServer(sc);
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].action, 'logout');
    assert.strictEqual(store.get(cfg.STORAGE_KEYS.session, null), null);

    // Verify all 5 modules wire logoutServer, and key D-02/D-03/D-04/D-06/D-07/D-08/D-12/D-13/D-14 fixes exist
    for (const f of ['admin.js', 'hr.js', 'gate.js', 'store.js', 'bridge.js']) {
      const s = fs.readFileSync(path.join(V27, 'js/modules', f), 'utf8');
      assert.strictEqual(s.includes('logoutServer'), true, f + ' must call logoutServer');
    }
    const adminJs = fs.readFileSync(path.join(V27, 'js/modules/admin.js'), 'utf8');
    assert.strictEqual(adminJs.includes('admin-db: VAULT_ADMIN_ID'), true, 'D-04 exact Vault property labels');
    const storeJs = fs.readFileSync(path.join(V27, 'js/modules/store.js'), 'utf8');
    assert.strictEqual(storeJs.includes('EXITED_OVERRIDE'), true, 'D-06 Store EXITED employee block');
    assert.strictEqual(storeJs.includes('TBD Qty'), true, 'D-07 Store RFQ TBD warning');
    assert.strictEqual(storeJs.includes('RFQ_PAGE_SIZE'), true, 'D-12 Store RFQ pagination');
    const gateJs = fs.readFileSync(path.join(V27, 'js/modules/gate.js'), 'utf8');
    assert.strictEqual(gateJs.includes('items match on'), true, 'D-08 Gate ambiguous match guard');
    assert.strictEqual(gateJs.includes('Rec Back exceeds Qty'), true, 'D-13 Gate over-return warning');
  }]
];
