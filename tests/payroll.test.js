'use strict';
const assert = require('assert');
const schema = require('../js/core/schema.js');

module.exports = [
  ['calcMonthlyPayroll applies EPF 15k cap, no ESI >21k, PT ₹200 >=21k', () => {
    const emp = schema.createEmployee({
      empId: 'BHLS-OR-M-001',
      category: 'Monthly Basis',
      compensation: { basic: 28000, da: 0, hra: 10000, allowance: 7000, advance: 2000, tds: 500 }
    });
    const r = schema.calcMonthlyPayroll(emp, true);
    assert.strictEqual(r.gross, 45000);
    assert.strictEqual(r.pfBase, 15000);
    assert.strictEqual(r.epf, 1800);
    assert.strictEqual(r.epsEr, 1250);
    assert.strictEqual(r.epfEr, 550);
    assert.strictEqual(r.edliEr, 75);
    assert.strictEqual(r.esi, 0);
    assert.strictEqual(r.pt, 200);
    assert.strictEqual(r.totalDed, 1800 + 0 + 200 + 2000 + 500);
    assert.strictEqual(r.net, 45000 - 4500);
  }],

  ['calcMonthlyPayroll applies EPF 25k cap when toggled off & ESI <=21k', () => {
    const emp = schema.createEmployee({
      empId: 'BHLS-OR-M-002',
      category: 'Monthly Basis',
      compensation: { basic: 18000, hra: 2000 }
    });
    const r = schema.calcMonthlyPayroll(emp, false);
    assert.strictEqual(r.gross, 20000);
    assert.strictEqual(r.pfBase, 18000);
    assert.strictEqual(r.epf, 2160);
    assert.strictEqual(r.esi, 150); // ceil(20000 * 0.0075)
    assert.strictEqual(r.esiEr, 650);
    assert.strictEqual(r.pt, 0); // < 21000
  }],

  ['calcDailyPayroll sums D1-D31 advances & computes opening/paid/closing', () => {
    const emp = schema.createEmployee({
      empId: 'BHLS-OR-D-001',
      category: 'Daily Wages Basis',
      compensation: {
        dailyRate: 950, bata: 150, advance: 500,
        dailyAdvances: { 1: 300, 5: 400, 12: 300 },
        openingBalances: { '2026-12': 1000 },
        paidAmounts: { '2026-12': 5000 }
      }
    });
    const r = schema.calcDailyPayroll(emp, 10, '2026-12');
    assert.strictEqual(r.baseWages, 9500);
    assert.strictEqual(r.bataTotal, 1500);
    assert.strictEqual(r.gross, 11000);
    assert.strictEqual(r.dailyAdvTotal, 1000);
    assert.strictEqual(r.adv, 1500);
    assert.strictEqual(r.net, 9500);
    assert.strictEqual(r.closing, 1000 + 11000 - 1500 - 5000); // 5500
  }],

  ['calcContractBilling computes Contract Employee 3rd engine correctly', () => {
    const emp = schema.createEmployee({
      empId: 'BHLS-OR-C-001',
      category: 'Contract Employee',
      contractorName: 'Partner Rigging Works',
      workOrder: 'WO-JTRWF-01',
      compensation: {
        contractRate: 1200, advance: 2000, tds: 600,
        paidAmounts: { '2026-12': 10000 }
      }
    });
    const r = schema.calcContractBilling(emp, 20, '2026-12');
    assert.strictEqual(r.gross, 24000);
    assert.strictEqual(r.totalDed, 2600);
    assert.strictEqual(r.net, 21400);
    assert.strictEqual(r.balance, 11400);
  }]
];
