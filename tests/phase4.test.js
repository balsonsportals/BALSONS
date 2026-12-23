/* Phase 4 Tests: hr.html, hr.js, hr-i18n.js, hr-register.html, hr-verify.html */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const i18n = require('../js/modules/hr-i18n.js');

const V27 = path.resolve(__dirname, '..');

function extractIds(html) {
  return new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
}

module.exports = [
  ['hr-i18n.js contains all 10 languages & all hr-register.html data-i18n keys exist', () => {
    const expected = ['en', 'hi', 'mr', 'or', 'bn', 'gu', 'ta', 'te', 'ml', 'kn'];
    assert.deepStrictEqual(Object.keys(i18n).sort(), expected.sort());
    const regHtml = fs.readFileSync(path.join(V27, 'hr-register.html'), 'utf8');
    const used = [...new Set([...regHtml.matchAll(/data-i18n="([^"]+)"/g)].map(m => m[1]))];
    const missing = used.filter(k => !i18n.en[k]);
    assert.deepStrictEqual(missing, [], 'Missing i18n keys: ' + missing.join(','));
  }],

  ['hr-register.html & hr-verify.html are public (no guardPage redirect), zero Base64/CDN', () => {
    for (const pg of ['hr-register.html', 'hr-verify.html']) {
      const html = fs.readFileSync(path.join(V27, pg), 'utf8');
      assert.strictEqual(/data:image\/|https?:\/\//i.test(html), false, pg + ' must have zero Base64/external URLs');
      assert.strictEqual(html.includes('guardPage'), false, pg + ' must remain publicly accessible');
      const ids = extractIds(html);
      const inline = [...html.matchAll(/<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi)].filter(m => !/src=/.test(m[0])).map(m => m[1]);
      inline.forEach((code, idx) => {
        new vm.Script(code, { filename: pg + '-' + idx });
        for (const m of code.matchAll(/\$\('([^']+)'\)/g)) {
          assert.strictEqual(ids.has(m[1]), true, pg + ' missing #' + m[1]);
        }
      });
    }
    const verHtml = fs.readFileSync(path.join(V27, 'hr-verify.html'), 'utf8');
    assert.strictEqual(verHtml.includes('projectEmployeeForVerify'), true, 'hr-verify.html must project minimal safe fields');
  }],

  ['hr.html & hr.js: IDs valid, zero hardcoded 1357/Base64/no-cors, Contract 3rd tab & lockedMonths', () => {
    const html = fs.readFileSync(path.join(V27, 'hr.html'), 'utf8');
    const js = fs.readFileSync(path.join(V27, 'js/modules/hr.js'), 'utf8');
    new vm.Script(js, { filename: 'hr.js' });
    assert.strictEqual(/data:image\/|https?:\/\//i.test(html), false, 'hr.html must have zero Base64/external URLs');
    assert.strictEqual(js.includes("'1357'"), false, 'Zero hardcoded 1357 PIN allowed');
    assert.strictEqual(js.includes('no-cors'), false, 'Zero no-cors allowed');
    assert.strictEqual(html.includes('pay-sub-contract'), true, 'Must include dedicated Contract Employee 3rd tab');
    assert.strictEqual(js.includes('calcContractBilling'), true, 'Must wire calcContractBilling');
    assert.strictEqual(js.includes('lockedMonths'), true, 'Must persist lockedMonths');
    assert.strictEqual(js.includes('projectEmployeeForGate'), true, 'Must sanitize HR->Gate bridge');
    assert.strictEqual(js.includes('HOLD EXIT'), true, 'Must surface Store HOLD EXIT');
    const ids = extractIds(html);
    for (const m of js.matchAll(/\$\('([^']+)'\)/g)) {
      if (['hr-toast', 'rev-cat', 'rev-con', 'rev-wo', 'btn-rev-approve', 'btn-rev-reject'].includes(m[1])) continue;
      assert.strictEqual(ids.has(m[1]), true, 'hr.html missing #' + m[1]);
    }
  }]
];
