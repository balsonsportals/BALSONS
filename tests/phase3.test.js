/* Phase 3 Integration Tests: index.html, admin.html, dossier.js, admin.js */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const cfg = require('../js/core/config.js');
const schema = require('../js/core/schema.js');
const storageMod = require('../js/core/storage.js');
const dossier = require('../js/modules/dossier.js');

const V27 = path.resolve(__dirname, '..');

function makeMemStore() {
  const mem = {};
  return storageMod.createStore({
    getItem: k => Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null,
    setItem: (k, v) => { mem[k] = String(v); },
    removeItem: k => { delete mem[k]; }
  });
}

function extractIds(html) {
  return new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
}

function extractScriptRefs(html) {
  return [...html.matchAll(/<script\s+src="\.\/([^"]+)"/g)].map(m => m[1]);
}

function extractInlineScripts(html) {
  return [...html.matchAll(/<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi)]
    .filter(m => !/src=/.test(m[0]))
    .map(m => m[1]);
}

module.exports = [
  ['index.html: local assets exist, zero Base64/CDN, inline JS parses & IDs match', () => {
    const html = fs.readFileSync(path.join(V27, 'index.html'), 'utf8');
    assert.strictEqual(/data:image\//i.test(html), false, 'index.html must have zero Base64 images');
    const idxExt = html.match(/https?:\/\/[^\s"'<>]+/g) || [];
    idxExt.forEach(u => assert.ok(u.startsWith('https://script.google.com'), 'Unexpected external URL in index.html: ' + u));
    assert.ok(html.length < 30000, 'index.html must stay lightweight (<30 KB), got ' + html.length);

    const refs = [...new Set([...html.matchAll(/(?:src|href)="\.\/([^"]+)"/g)].map(m => m[1]))];
    refs.forEach(r => {
      if (r.startsWith('docs/user-manual/')) return; // Planned Phase 9 deliverable
      if (r === 'hr-register.html' || r === 'hr.html' || r === 'gate.html' || r === 'store.html') return; // Phases 4-6
      assert.strictEqual(fs.existsSync(path.join(V27, r)), true, 'Missing asset: ' + r);
    });

    extractScriptRefs(html).forEach(s => {
      new vm.Script(fs.readFileSync(path.join(V27, s), 'utf8'), { filename: s });
    });
    extractInlineScripts(html).forEach((code, idx) => {
      new vm.Script(code, { filename: 'index-inline-' + idx });
      const ids = extractIds(html);
      for (const m of code.matchAll(/\$\('([^']+)'\)/g)) {
        assert.strictEqual(ids.has(m[1]), true, 'index.html missing element id #' + m[1]);
      }
    });
  }],

  ['admin.html: local assets exist, zero Base64/CDN, all JS IDs & scripts valid', () => {
    const html = fs.readFileSync(path.join(V27, 'admin.html'), 'utf8');
    assert.strictEqual(/data:image\//i.test(html), false, 'admin.html must have zero Base64 images');
    const externalHits = html.match(/https?:\/\/[^\s"'<>]+/g) || [];
    externalHits.forEach(u => {
      assert.ok(u.startsWith('https://script.google.com') || u.startsWith('https://drive.google.com'), 'Unexpected external URL: ' + u);
    });

    const ids = extractIds(html);
    const adminJs = fs.readFileSync(path.join(V27, 'js/modules/admin.js'), 'utf8');
    new vm.Script(adminJs, { filename: 'admin.js' });
    for (const m of adminJs.matchAll(/\$\('([^']+)'\)/g)) {
      if (m[1] === 'adm-toast') continue; // Created dynamically
      assert.strictEqual(ids.has(m[1]), true, 'admin.html missing element id #' + m[1]);
    }
    const dossierJs = fs.readFileSync(path.join(V27, 'js/modules/dossier.js'), 'utf8');
    new vm.Script(dossierJs, { filename: 'dossier.js' });
    assert.strictEqual(dossierJs.includes('#p-admin-sec'), false, 'Stale #p-admin-sec link must be gone');
    for (const id of ['dos-chips', 'dos-tbody', 'dos-search', 'dos-status', 'dos-btn-refresh', 'dos-btn-csv', 'dos-drawer-bg']) {
      assert.strictEqual(ids.has(id), true, 'admin.html missing dossier id #' + id);
    }
  }],

  ['dossier.js: builds 360° index from canonical stores, flags HOLD_EXIT, TPI/Cal & overdue Challan', () => {
    const st = makeMemStore();
    const hr = st.defaults.hr();
    hr.employees.push(schema.createEmployee({
      empId: 'BHLS-OR-D-001', name: 'Ramesh Welder', category: 'Daily Wages Basis', dept: 'Welding',
      compliance: { medicalExpiry: '2020-01-01', policeStatus: 'Verified' }
    }));
    st.set(cfg.STORAGE_KEYS.hr, hr);

    const storeDB = st.defaults.store();
    storeDB.tools.push(schema.createTool({
      toolCode: 'MT-005', name: 'Torque Wrench', certReq: true,
      tpiExpiry: '2029-01-01', calExpiry: '2020-01-01', qty: 2
    }));
    storeDB.loans.push(schema.createCustodyLoan({
      loanId: 'LN-10', toolCode: 'MT-005', toolName: 'Torque Wrench', qty: 1,
      empId: 'BHLS-OR-D-001', status: 'ISSUED'
    }));
    st.set(cfg.STORAGE_KEYS.store, storeDB);

    const gate = st.defaults.gate();
    gate.challans.push(schema.createChallan({
      challanNo: 'BHLS-CHL-26-27-0001', type: 'Returnable', status: 'OPEN', dueDate: '2020-01-01'
    }));
    st.set(cfg.STORAGE_KEYS.gate, gate);

    const recs = dossier.buildRecords(st);
    const empRec = recs.find(r => r.uid === 'emp:BHLS-OR-D-001');
    const toolRec = recs.find(r => r.uid === 'tool:MT-005');
    const chlRec = recs.find(r => r.uid === 'chl:BHLS-CHL-26-27-0001');
    const vaultRecs = recs.filter(r => r.type === 'vault');

    assert.strictEqual(empRec.statusText, 'HOLD EXIT');
    assert.strictEqual(empRec.severity, 'action');
    assert.strictEqual(toolRec.statusText, 'CERT EXPIRED');
    assert.strictEqual(toolRec.kpis[1].val, '1', 'Active loans count must be 1');
    assert.strictEqual(chlRec.statusText, 'OVERDUE');
    assert.strictEqual(vaultRecs.length, 4);
    assert.strictEqual(vaultRecs[0].statusText, 'UNLINKED');

    // Filter test
    assert.strictEqual(dossier.filterRecords(recs, { filterType: 'alerts' }).length, 3);
    assert.strictEqual(dossier.filterRecords(recs, { filterType: 'all', query: 'torque' }).length, 1);
  }],

  ['dossier.js: empty canonical stores show 0 employees/tools/challans (no stale demo data)', () => {
    const st = makeMemStore();
    const recs = dossier.buildRecords(st);
    assert.strictEqual(recs.filter(r => r.type === 'employee').length, 0);
    assert.strictEqual(recs.filter(r => r.type === 'tool').length, 0);
    assert.strictEqual(recs.filter(r => r.type === 'challan').length, 0);
    assert.strictEqual(recs.filter(r => r.type === 'vault').length, 4);
  }],

  ['Phase 3 regressions: https URL check, confirm() on delete, server init, print unclip & resume exclusivity', () => {
    const idx = fs.readFileSync(path.join(V27, 'index.html'), 'utf8');
    const adm = fs.readFileSync(path.join(V27, 'js/modules/admin.js'), 'utf8');
    const printCss = fs.readFileSync(path.join(V27, 'css/print.css'), 'utf8');

    // index.html resume must hide login & setup cleanly and clear error on input
    assert.strictEqual(idx.includes("$('sec-login').classList.add('hidden');\n        $('sec-setup').classList.add('hidden');\n        $('sec-resume').classList.remove('hidden');"), true);
    assert.strictEqual(idx.includes("else if (auth.needsFirstRunSetup())"), true);
    assert.strictEqual(idx.includes("$('login-user').addEventListener('input'"), true);

    // admin.js enforces https://, checks savePolicy srv.ok, confirms delete, throttles touchSession, adds server bootstrap
    assert.strictEqual(adm.includes('isValidHttpsUrl'), true);
    assert.strictEqual(/savePolicy[\s\S]{0,200}srv\.ok/.test(adm), true);
    assert.strictEqual(adm.includes('root.confirm('), true);
    assert.strictEqual(adm.includes('lastTouchMs'), true);
    assert.strictEqual(adm.includes("btn-server-init-admin"), true);
    assert.strictEqual(adm.includes("root.addEventListener('storage'"), true);

    // print.css unclips dossier modal on print
    assert.strictEqual(printCss.includes('body.dos-printing .dos-drawer-bg .modal'), true);
    assert.strictEqual(printCss.includes('max-height: none !important;'), true);
    assert.strictEqual((printCss.match(/\{/g) || []).length, (printCss.match(/\}/g) || []).length, 'print.css braces must balance');

    // Multi-device connect flow & Vault Folder IDs display
    assert.strictEqual(idx.includes('sec-connect'), true);
    assert.strictEqual(idx.includes('btn-connect-existing'), true);
    assert.strictEqual(idx.includes('else if (getAdminEndpoint())'), true);
    assert.strictEqual(adm.includes('adm-vault-ids-wrap'), true);
    assert.strictEqual(adm.includes('adm-vault-ids'), true);
  }]
];
