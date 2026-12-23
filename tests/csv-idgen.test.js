'use strict';
const assert = require('assert');
const csv = require('../js/core/csv.js');
const idgen = require('../js/core/idgen.js');

module.exports = [
  ['buildCSV emits real newlines (never literal \\n) and escapes quotes', () => {
    const out = csv.buildCSV(['Ref', 'Party'], [['BHLS-CHL-26-27-0001', 'JTRWFPL, "Odisha"']]);
    assert.strictEqual(out.includes('\\n'), false, 'CSV must not contain literal backslash-n');
    const lines = out.split('\n');
    assert.strictEqual(lines.length, 2);
    assert.strictEqual(lines[1], '"BHLS-CHL-26-27-0001","JTRWFPL, ""Odisha"""');
  }],

  ['neutralizeCell blocks CSV formula injection while keeping negative numbers', () => {
    assert.strictEqual(csv.neutralizeCell('=SUM(A1:A5)'), "'=SUM(A1:A5)");
    assert.strictEqual(csv.neutralizeCell('+cmd|x'), "'+cmd|x");
    assert.strictEqual(csv.neutralizeCell('@evil'), "'@evil");
    assert.strictEqual(csv.neutralizeCell('-42.5'), '-42.5');
    assert.strictEqual(csv.neutralizeCell('-HYPERLINK(x)'), "'-HYPERLINK(x)");
    assert.strictEqual(csv.neutralizeCell('   =CMD|x'), "'   =CMD|x");
  }],

  ['nextEmpId uses max+1 after deletions for M, D and C categories', () => {
    const emps = [
      { empId: 'BHLS-OR-M-001' },
      { empId: 'BHLS-OR-M-005' },
      { empId: 'BHLS-OR-D-009' },
      { empId: 'BHLS-OR-C-003' }
    ];
    assert.strictEqual(idgen.nextEmpId(emps, 'Monthly Basis'), 'BHLS-OR-M-006');
    assert.strictEqual(idgen.nextEmpId(emps, 'Daily Wages Basis'), 'BHLS-OR-D-010');
    assert.strictEqual(idgen.nextEmpId(emps, 'Contract Employee'), 'BHLS-OR-C-004');
  }],

  ['nextChallanNo follows Indian FY rollover (March vs April)', () => {
    assert.strictEqual(idgen.getIndianFY('2027-03-31'), '26-27');
    assert.strictEqual(idgen.getIndianFY('2027-04-01'), '27-28');
    assert.strictEqual(idgen.getIndianFY(new Date('2027-03-31')), '26-27');
    assert.strictEqual(idgen.getIndianFY(new Date('2027-04-01')), '27-28');
    const list = [{ challanNo: 'BHLS-CHL-26-27-0004' }, { challanNo: 'BHLS-CHL-26-27-0001' }];
    assert.strictEqual(idgen.nextChallanNo(list, new Date('2026-12-23')), 'BHLS-CHL-26-27-0005');
    assert.strictEqual(idgen.nextChallanNo(list, new Date('2027-04-02')), 'BHLS-CHL-27-28-0001');
  }],

  ['nextToolCode uses prefix max+1 after deletions', () => {
    const tools = [{ toolCode: 'HF-001' }, { toolCode: 'HF-079' }, { toolCode: 'LR-050' }];
    assert.strictEqual(idgen.nextToolCode(tools, 'Hardware & Fasteners'), 'HF-080');
    assert.strictEqual(idgen.nextToolCode(tools, 'Lifting & Rigging Equipment'), 'LR-051');
  }]
];
