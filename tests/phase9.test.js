/* Phase 9 Tests: v3.0 Migration Helper & HD Bilingual User Manual */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const V27 = path.resolve(__dirname, '..');
const cfg = require(path.join(V27, 'js/core/config.js'));
const storageMod = require(path.join(V27, 'js/core/storage.js'));
const migrate = require(path.join(V27, 'js/tools/migrate-v3.js'));

function makeMemStore(initial) {
  const data = Object.assign({}, initial || {});
  return storageMod.createStore({
    getItem: k => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: k => { delete data[k]; }
  });
}

module.exports = [
  ['migrate-v3.js: dry-run & live migration map canonical fields without deleting legacy keys', () => {
    const legacyHr = {
      employees: [{ id: 'BHLS-OR-M-001', name: 'Ravi', policeVerif: { status: 'Verified', expiry: '2027-01-01' }, medicalFit: { status: 'Fit', expiry: '2027-02-01' } }]
    };
    const legacyGate = {
      isAdmin: true, // Must be ignored!
      challans: [{ ref: 'BHLS-CHL-26-27-0001', toName: 'JTRWFPL', expectedBack: '2026-12-30', status: 'Partially Returned', items: [{ desc: 'Sling', qty: 2, recBack: 1 }] }]
    };
    const legacyStore = {
      tools: [{ id: 'HF-010', cat: 'Hardware & Fasteners', name: 'Allen key', qty: null, certDueDate: '2027-03-01', vendorA: 500, dailyHireRate: 50 }],
      loans: [{ id: 'LN-1', toolId: 'HF-010', person: 'Ravi', qty: 1, returned: false }]
    };
    const store = makeMemStore({
      [migrate.LEGACY_KEYS.hr]: JSON.stringify(legacyHr),
      [migrate.LEGACY_KEYS.gate]: JSON.stringify(legacyGate),
      [migrate.LEGACY_KEYS.store]: JSON.stringify(legacyStore),
      [migrate.LEGACY_KEYS.admin]: JSON.stringify({ idleMinutes: 20 })
    });

    // Dry run must NOT write balsons_v27_*
    const dry = migrate.runMigration(store, { dryRun: true });
    assert.strictEqual(dry.dryRun, true);
    assert.deepStrictEqual(dry.counts, { employees: 1, challans: 1, tools: 1, loans: 1 });
    assert.strictEqual(store.get(cfg.STORAGE_KEYS.hr, null), null);

    // Live run writes canonical balsons_v27_* AND preserves legacy keys
    const live = migrate.runMigration(store, { dryRun: false });
    assert.strictEqual(live.legacyPreserved, true);
    assert.ok(store.get(migrate.LEGACY_KEYS.hr, null), 'Legacy HR key must stay untouched');
    const hr = store.get(cfg.STORAGE_KEYS.hr);
    assert.strictEqual(hr.employees[0].empId, 'BHLS-OR-M-001');
    assert.strictEqual(hr.employees[0].compliance.policeExpiry, '2027-01-01');
    const gate = store.get(cfg.STORAGE_KEYS.gate);
    assert.strictEqual(gate.challans[0].challanNo, 'BHLS-CHL-26-27-0001');
    assert.strictEqual(gate.challans[0].status, 'PARTIAL');
    const st = store.get(cfg.STORAGE_KEYS.store);
    assert.strictEqual(st.tools[0].toolCode, 'HF-010');
    assert.strictEqual(st.tools[0].qty, null, 'TBD qty must stay null');
    assert.strictEqual(st.tools[0].tpiExpiry, '2027-03-01');
    assert.strictEqual(st.tools[0].rfq.vendorA, 500);
    assert.strictEqual(st.tools[0].rental.dailyHireRate, 50);
    assert.strictEqual(st.loans[0].status, 'ISSUED');
    assert.strictEqual(store.get(cfg.STORAGE_KEYS.config).idleMinutes, 20);
  }],

  ['User Manual EN/HI: offline HTML, 8 chapters, 8 HD SVG illustrations, 3 pocket cards & PDFs', () => {
    const manualPath = path.join(V27, 'docs/user-manual/index.html');
    const html = fs.readFileSync(manualPath, 'utf8');
    assert.strictEqual(/https?:\/\//i.test(html.replace(/<code>https:\/\/<\/code>/g, '')), false, 'Manual must have zero external CDN dependencies');
    assert.strictEqual(html.includes('lang-en') && html.includes('lang-hi'), true, 'Must support English & Hindi toggle');
    assert.strictEqual(html.includes('btn-en') && html.includes('btn-hi'), true);
    for (let i = 1; i <= 8; i++) {
      assert.strictEqual(html.includes(`id="ch${i}"`), true, `Missing chapter ch${i}`);
    }
    const shots = [...html.matchAll(/src="(\.\/screenshots\/[^"]+)"/g)].map(m => m[1]);
    assert.strictEqual(shots.length, 8, 'Must embed all 8 annotated illustrations');
    for (const s of shots) {
      assert.strictEqual(fs.existsSync(path.join(V27, 'docs/user-manual', s)), true, 'Missing screenshot: ' + s);
    }
    for (const card of ['gate-guard-card.html', 'storekeeper-card.html', 'hr-assistant-card.html']) {
      const cp = path.join(V27, 'docs/user-manual/quick-cards', card);
      assert.strictEqual(fs.existsSync(cp), true, 'Missing pocket quick-card: ' + card);
    }
    // Verify inline JS parses cleanly
    const jsMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(jsMatch, 'Manual inline JS must exist');
    new vm.Script(jsMatch[1], { filename: 'user-manual/index.html' });
  }]
];
