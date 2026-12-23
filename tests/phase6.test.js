/* Phase 6 Tests: store-seed.js, store.html & store.js */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const V27 = path.resolve(__dirname, '..');

module.exports = [
  ['store-seed.js: exact 261 SKUs, 9 HSE gaps, HF-010/HF-079 null TBD & zero mojibake', () => {
    const seed = require(path.join(V27, 'js/data/store-seed.js'));
    assert.strictEqual(seed.tools.length, 261, 'Must preserve exact 261 SKUs');
    assert.strictEqual(seed.hseGaps.length, 9, 'Must preserve exact 9 HSE gaps');
    const hf010 = seed.tools.find(t => t.toolCode === 'HF-010');
    const hf079 = seed.tools.find(t => t.toolCode === 'HF-079');
    assert.strictEqual(hf010 && hf010.qty, null, 'HF-010 qty must stay null TBD');
    assert.strictEqual(hf079 && hf079.qty, null, 'HF-079 qty must stay null TBD');
    assert.strictEqual(seed.tools.filter(t => t.certReq).length, 84, 'Must have 84 certReq SKUs');
    assert.strictEqual(seed.tools.filter(t => t.buyRent === 'Evaluate Rent').length, 23, 'Must have 23 Evaluate Rent SKUs');
    const hf083 = seed.tools.find(t => t.toolCode === 'HF-083');
    assert.strictEqual(hf083.name.includes('Ø20'), true, 'HF-083 mojibake must be fixed to Ø20');
    assert.strictEqual(/Ã|Â|â€|\uFFFD/.test(JSON.stringify(seed)), false, 'Zero mojibake allowed in seed');
    assert.strictEqual(seed.hseGaps.every(g => /^HSE-\d{3}$/.test(g.gapId)), true, 'All HSE gaps must have canonical gapId');
  }],

  ['store.html & store.js: zero Base64/CDN/no-cors/1234, safe Storekeeper mode, Safety Lock & IDs valid', () => {
    const html = fs.readFileSync(path.join(V27, 'store.html'), 'utf8');
    const js = fs.readFileSync(path.join(V27, 'js/modules/store.js'), 'utf8');
    new vm.Script(js, { filename: 'store.js' });

    assert.strictEqual(/data:image\/|https?:\/\//i.test(html), false, 'store.html must have zero Base64/external CDN');
    assert.strictEqual(js.includes("'1234'"), false, 'Zero hardcoded 1234 PIN allowed');
    assert.strictEqual(js.includes('no-cors'), false, 'Zero no-cors allowed');
    assert.strictEqual(js.includes("var viewMode = (session.role === 'admin') ? 'admin' : 'storekeeper';"), true, 'Must start Store seat in safe storekeeper mode');
    assert.strictEqual(js.includes("viewMode === 'procurement'"), true, 'Must support procurement read-only mode');
    assert.strictEqual(js.includes('SAFETY LOCK'), true, 'Must enforce expired TPI/Cal Safety Lock');
    assert.strictEqual(js.includes('computeExitClearanceHolds'), true, 'Must publish HR HOLD_EXIT bridge');
    assert.strictEqual(js.includes('store_to_gate'), true, 'Must publish Store -> Gate passes');
    assert.strictEqual(js.includes('syncMerge'), true, 'Must use timestamp syncMerge with store-db');
    assert.strictEqual(js.includes('csv.downloadCSV'), true, 'Must use RFC-4180 CSV exporter');
    assert.strictEqual(js.includes('calcRentalBurnRate'), true, 'Must use 70% rental burn-rate calculator');

    const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
    const dynIds = new Set(['st-toast', 'btn-jump-tbd', 'btn-pg-prev', 'btn-pg-next', 'btn-rfq-prev', 'btn-rfq-next', 'btn-qr-load-tool', 'btn-qr-edit-tool', 'btn-qr-load-emp']);
    for (const m of js.matchAll(/\$\('([^']+)'\)/g)) {
      if (dynIds.has(m[1])) continue;
      assert.strictEqual(ids.has(m[1]), true, 'store.html missing #' + m[1]);
    }
    const idList = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
    assert.strictEqual(idList.length, ids.size, 'store.html must have zero duplicate IDs');
  }],

  ['store.js: offline-safe seed loads via schema.createTool & preserves HOLD_EXIT / syncMerge contract', () => {
    const schema = require(path.join(V27, 'js/core/schema.js'));
    const seed = require(path.join(V27, 'js/data/store-seed.js'));
    const mapped = seed.tools.map(t => schema.createTool(t));
    assert.strictEqual(mapped.length, 261);
    assert.strictEqual(mapped.find(t => t.toolCode === 'HF-010').qty, null);
    assert.strictEqual(mapped.find(t => t.toolCode === 'HF-079').qty, null);
    assert.strictEqual(schema.availQty(mapped.find(t => t.toolCode === 'HF-010')), null);

    const loan = schema.createCustodyLoan({ loanId: 'LN-1', toolCode: 'LR-001', qty: 1, empId: 'BHLS-OR-M-001', holderName: 'Ravi', status: 'ISSUED' });
    const holds = schema.computeExitClearanceHolds([loan]);
    assert.strictEqual(holds.length, 1);
    assert.strictEqual(holds[0].empId, 'BHLS-OR-M-001');
    assert.strictEqual(holds[0].status, 'HOLD_EXIT');

    const retLoan = schema.createCustodyLoan({ ...loan, status: 'RETURNED', returnedAt: '2026-12-23' });
    assert.strictEqual(schema.computeExitClearanceHolds([retLoan]).length, 0);
  }]
];
