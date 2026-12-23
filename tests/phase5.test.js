/* Phase 5 Tests: gate.html & gate.js */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const V27 = path.resolve(__dirname, '..');

module.exports = [
  ['gate.html & gate.js: zero Base64/CDN/no-cors/1357, starts in Guard mode, smart QR & real CSV', () => {
    const html = fs.readFileSync(path.join(V27, 'gate.html'), 'utf8');
    const js = fs.readFileSync(path.join(V27, 'js/modules/gate.js'), 'utf8');
    new vm.Script(js, { filename: 'gate.js' });

    assert.strictEqual(/data:image\/|https?:\/\//i.test(html), false, 'gate.html must have zero Base64/external CDN');
    assert.strictEqual(js.includes("'1357'"), false, 'Zero hardcoded 1357 PIN allowed');
    assert.strictEqual(js.includes('no-cors'), false, 'Zero no-cors allowed');
    assert.strictEqual(js.includes("\\\\n"), false, 'Must never emit literal backslash-n');
    assert.strictEqual(js.includes("var editMode = (session.role === 'admin') ? 'admin' : 'guard';"), true, 'Must start Gate seat in Guard mode');
    assert.strictEqual(js.includes('routeQrForGate'), true, 'Must use smart QR routing');
    assert.strictEqual(js.includes('idgen.nextChallanNo'), true, 'Must use FY-aware Challan v4 numbering');
    assert.strictEqual(js.includes('csv.downloadCSV'), true, 'Must use RFC-4180 CSV exporter');
    assert.strictEqual(html.includes('chl-stamp'), false, 'Stamp belongs in print-surface JS');
    assert.strictEqual(js.includes('chl-stamp'), true, 'Must preserve tilted red Challan v4 stamp on print');

    const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
    for (const m of js.matchAll(/\$\('([^']+)'\)/g)) {
      if (['gt-toast', 'btn-qr-act-chl', 'btn-qr-act-tool'].includes(m[1])) continue;
      assert.strictEqual(ids.has(m[1]), true, 'gate.html missing #' + m[1]);
    }
    const idList = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
    assert.strictEqual(idList.length, ids.size, 'gate.html must have zero duplicate IDs');
  }]
];
