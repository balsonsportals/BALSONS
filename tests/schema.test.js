'use strict';
const assert = require('assert');
const cfg = require('../js/core/config.js');
const schema = require('../js/core/schema.js');
const storageMod = require('../js/core/storage.js');

module.exports = [
  ['Config has fresh empty Drive Vault slots (no legacy v3.0 IDs)', () => {
    Object.values(cfg.VAULT_SCHEMA).forEach(v => {
      assert.strictEqual(v.folderId, '');
      assert.strictEqual(v.url, '');
    });
    assert.strictEqual(cfg.HOSTING.googleAccount, 'balsonsportals@gmail.com');
    assert.strictEqual(cfg.SECURITY.pinLength, 6);
    assert.deepStrictEqual(cfg.HR_CATEGORIES, ['Monthly Basis', 'Daily Wages Basis', 'Contract Employee']);
  }],

  ['isValidPin6 strictly accepts 6 digits and rejects 4-digit PINs', () => {
    assert.strictEqual(schema.isValidPin6('123456'), true);
    assert.strictEqual(schema.isValidPin6('009876'), true);
    assert.strictEqual(schema.isValidPin6('1234'), false);
    assert.strictEqual(schema.isValidPin6('12345'), false);
    assert.strictEqual(schema.isValidPin6('1234567'), false);
    assert.strictEqual(schema.isValidPin6('12ab56'), false);
  }],

  ['projectEmployeeForGate strips salary, Aadhaar, PAN, bank, phone & docs', () => {
    const emp = schema.createEmployee({
      empId: 'bhls-or-m-001',
      name: 'Rajesh Kumar',
      dept: 'Rigging & Crane',
      phone: '9999999999',
      compensation: { basic: 40000, hra: 15000 },
      kyc: { aadhaar: '1234-5678-9012', pan: 'ABCDE1234F', bankAcc: '1234567890' },
      compliance: { idExpiry: '2027-06-30', medicalExpiry: '2027-01-15' },
      docs: { aadhaar: 'data:image/png;base64,secret' }
    });
    const proj = schema.projectEmployeeForGate(emp);
    assert.deepStrictEqual(Object.keys(proj).sort(), ['dept', 'empId', 'idExpiry', 'name', 'status']);
    assert.strictEqual(proj.empId, 'BHLS-OR-M-001');
    assert.strictEqual(proj.compensation, undefined);
    assert.strictEqual(proj.kyc, undefined);
    assert.strictEqual(proj.docs, undefined);
  }],

  ['projectEmployeeForVerify exposes only minimal read-only verification fields', () => {
    const emp = schema.createEmployee({
      empId: 'BHLS-OR-D-002',
      name: 'Worker Two',
      role: 'Welder',
      phone: '9876543210',
      kyc: { aadhaar: '9999-9999-9999', bankAcc: '00001111' },
      compensation: { dailyRate: 950 }
    });
    const v = schema.projectEmployeeForVerify(emp);
    assert.strictEqual(v.phone, undefined);
    assert.strictEqual(v.kyc, undefined);
    assert.strictEqual(v.compensation, undefined);
    assert.strictEqual(v.empId, 'BHLS-OR-D-002');
  }],

  ['Store tool preserves null TBD qty (HF-010/HF-079) and computes L1 rate', () => {
    const t = schema.createTool({
      toolCode: 'HF-010',
      name: 'Allen key ball head long size',
      qty: null,
      rfq: { vendorA: 1200, vendorB: 980, vendorC: 1100, gstPct: 18 }
    });
    assert.strictEqual(t.qty, null);
    assert.strictEqual(schema.availQty(t), null);
    assert.strictEqual(t.rfq.l1, 980);
  }],

  ['Store TPI state thresholds & Rental Burn-Rate 70% BUY_NOW rule', () => {
    const expiredTool = schema.createTool({ toolCode: 'LR-001', certReq: true, tpiExpiry: '2026-12-20' });
    const soonTool = schema.createTool({ toolCode: 'LR-002', certReq: true, tpiExpiry: '2027-01-10' });
    const validTool = schema.createTool({ toolCode: 'LR-003', certReq: true, tpiExpiry: '2027-06-01' });
    assert.strictEqual(schema.getTpiState(expiredTool, '2026-12-23'), 'expired');
    assert.strictEqual(schema.getTpiState(soonTool, '2026-12-23'), 'soon');
    assert.strictEqual(schema.getTpiState(validTool, '2026-12-23'), 'valid');

    const rentTool = schema.createTool({
      toolCode: 'PT-009', qty: 1,
      rfq: { vendorA: 10000 },
      rental: { dailyHireRate: 1000, hireStartDate: '2026-12-16' } // 8 days incl -> 8000 = 80% >= 70%
    });
    const burn = schema.calcRentalBurnRate(rentTool, '2026-12-23');
    assert.strictEqual(burn.days, 8);
    assert.strictEqual(burn.accrued, 8000);
    assert.strictEqual(burn.pct, 80);
    assert.strictEqual(burn.recommendation, 'BUY_NOW');
  }],

  ['computeExitClearanceHolds detects ISSUED loans & ignores RETURNED loans', () => {
    const loans = [
      schema.createCustodyLoan({ loanId: 'LN-1', toolCode: 'LR-001', qty: 1, empId: 'BHLS-OR-D-001', status: 'ISSUED' }),
      schema.createCustodyLoan({ loanId: 'LN-2', toolCode: 'HF-002', qty: 2, empId: 'BHLS-OR-D-001', status: 'ISSUED' }),
      schema.createCustodyLoan({ loanId: 'LN-3', toolCode: 'PT-001', qty: 1, empId: 'BHLS-OR-M-001', status: 'RETURNED' })
    ];
    const holds = schema.computeExitClearanceHolds(loans);
    assert.deepStrictEqual(holds, [{ empId: 'BHLS-OR-D-001', openToolsCount: 2, status: 'HOLD_EXIT' }]);
  }],

  ['computeChallanStatus resolves OPEN / PARTIAL / CLOSED accurately', () => {
    assert.strictEqual(schema.computeChallanStatus([{ desc: 'Sling', qty: 4, recBack: 0 }], 'Returnable'), 'OPEN');
    assert.strictEqual(schema.computeChallanStatus([{ desc: 'Sling', qty: 4, recBack: 2 }], 'Returnable'), 'PARTIAL');
    assert.strictEqual(schema.computeChallanStatus([{ desc: 'Sling', qty: 4, recBack: 4 }], 'Returnable'), 'CLOSED');
    assert.strictEqual(schema.computeChallanStatus([{ desc: 'Grinder', qty: 1, recBack: 0 }], 'Non-Returnable'), 'CLOSED');
  }],

  ['Storage defaults preserve lockedMonths across save/reload', () => {
    const mem = {};
    const fakeLS = {
      getItem: k => Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null,
      setItem: (k, v) => { mem[k] = v; },
      removeItem: k => { delete mem[k]; }
    };
    const st = storageMod.createStore(fakeLS);
    const hr = st.defaults.hr();
    hr.lockedMonths['2026-12'] = true;
    const res = st.set(cfg.STORAGE_KEYS.hr, hr);
    assert.strictEqual(res.ok, true);
    const reloaded = st.get(cfg.STORAGE_KEYS.hr, st.defaults.hr());
    assert.strictEqual(reloaded.lockedMonths['2026-12'], true);
  }],

  ['Regression: TERMINATED/Resigned never reactivate, unsafe URLs blocked & qty=0 rental is ₹0', () => {
    assert.strictEqual(schema.createEmployee({ empId: 'BHLS-OR-D-099', status: 'TERMINATED' }).status, 'EXITED');
    assert.strictEqual(schema.createEmployee({ empId: 'BHLS-OR-D-100', status: 'Resigned' }).status, 'EXITED');
    assert.strictEqual(schema.createEmployee({ empId: 'BHLS-OR-D-101', status: 'Suspended' }).status, 'ON_HOLD');
    assert.strictEqual(schema.projectEmployeeForGate({ empId: 'BHLS-OR-D-102', name: 'X', status: 'Terminated' }).status, 'EXITED');

    assert.strictEqual(schema.createVaultDoc({ title: 'Bad', url: 'javascript:alert(1)' }).url, '');
    assert.strictEqual(schema.createVaultDoc({ title: 'Bad2', url: 'data:text/html,<script>' }).url, '');
    assert.strictEqual(schema.createVaultDoc({ title: 'Good', url: 'https://drive.google.com/drive/folders/abc' }).url, 'https://drive.google.com/drive/folders/abc');
    assert.strictEqual(schema.createTool({ toolCode: 'PT-1', certUrl: 'javascript:x', imgUrl: './assets/logo.png' }).certUrl, '');

    const zeroBurn = schema.calcRentalBurnRate(
      schema.createTool({ toolCode: 'PT-9', qty: 0, rfq: { vendorA: 1000 }, rental: { dailyHireRate: 500, hireStartDate: '2026-12-20' } }),
      '2026-12-23'
    );
    assert.strictEqual(zeroBurn.accrued, 0);
    assert.strictEqual(zeroBurn.recommendation, 'ZERO_QTY');

    // Valid TPI + EXPIRED Calibration must report expired (not valid!)
    const mixedCert = schema.createTool({ toolCode: 'MT-001', certReq: true, tpiExpiry: '2028-01-01', calExpiry: '2026-12-01' });
    assert.strictEqual(schema.getTpiState(mixedCert, '2026-12-23'), 'expired');

    // Non-Returnable case-insensitive & Infinity loan qty rejected & radar sorted most-urgent first
    assert.strictEqual(schema.createChallan({ challanNo: 'BHLS-CHL-26-27-0010', type: 'non-returnable' }).type, 'Non-Returnable');
    assert.throws(() => schema.createCustodyLoan({ toolCode: 'HF-001', qty: Infinity }));
    const sortedRadar = schema.computeExpiryRadar('2026-12-23', {
      challans: [
        schema.createChallan({ challanNo: 'C-2', type: 'Returnable', status: 'OPEN', dueDate: '2026-12-20' }),
        schema.createChallan({ challanNo: 'C-1', type: 'Returnable', status: 'OPEN', dueDate: '2026-12-10' })
      ]
    });
    assert.strictEqual(sortedRadar.expired[0].ref, 'C-1', 'Most overdue item must sort first');
  }]
];
