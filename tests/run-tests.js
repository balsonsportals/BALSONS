/* BALSONS v2027 Phase 1 — Zero-Dependency Node Test Runner */
'use strict';

const suites = [
  ['Schema, Privacy & Store Calculators', require('./schema.test.js')],
  ['HR 3-Engine Payroll & Billing', require('./payroll.test.js')],
  ['CSV Exporter & Collision-Free ID Gen', require('./csv-idgen.test.js')],
  ['QR Routing, RBAC & Expiry Radar', require('./qr-rbac-expiry.test.js')],
  ['6-Digit Auth, 1-Seat Policy & Sync Queue', require('./auth-sync.test.js')],
  ['Apps Script Backends (GAS Mock Harness)', require('./backend.test.js')],
  ['Phase 3 UI, Login & 360° Dossier', require('./phase3.test.js')],
  ['Phase 4 HR Portal & Public Field Pages', require('./phase4.test.js')],
  ['Phase 5 Main Gate Portal & Challan v4', require('./phase5.test.js')],
  ['Phase 6 Store Manager Portal (261 SKUs & HSE)', require('./phase6.test.js')],
  ['Phase 7 Control Dock, Vault Upload & Bridge Loops', require('./phase7.test.js')],
  ['Phase 8 Offline PWA, GitHub Pages & Hardening', require('./phase8.test.js')],
  ['Phase 9 Migration Helper & HD EN/HI User Manual', require('./phase9.test.js')]
];

(async () => {
  let passed = 0;
  let failed = 0;

  for (const [suiteName, tests] of suites) {
    console.log('\n=== ' + suiteName + ' ===');
    for (const [name, fn] of tests) {
      try {
        await fn();
        passed++;
        console.log('  [PASS] ' + name);
      } catch (err) {
        failed++;
        console.error('  [FAIL] ' + name + ' -> ' + (err && err.stack ? err.stack.split('\n')[0] : err));
      }
    }
  }

  console.log('\n-----------------------------------------');
  console.log(`TOTAL: ${passed + failed} | PASS: ${passed} | FAIL: ${failed}`);
  console.log('-----------------------------------------');
  if (failed > 0) process.exit(1);
})();
