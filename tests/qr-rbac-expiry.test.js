'use strict';
const assert = require('assert');
const qr = require('../js/core/qr.js');
const auth = require('../js/core/auth.js');
const schema = require('../js/core/schema.js');

module.exports = [
  ['parseUniversalQR recognizes employee, challan, Store SKUs & JSON', () => {
    assert.strictEqual(qr.parseUniversalQR('BHLS-CHL-26-27-0001').type, 'challan');
    assert.strictEqual(qr.parseUniversalQR('ID: BHLS-OR-C-004\nName: Amit').type, 'employee');
    assert.strictEqual(qr.parseUniversalQR('ID: BHLS-OR-C-004\nName: Amit').id, 'BHLS-OR-C-004');
    assert.strictEqual(qr.parseUniversalQR('HF-079').type, 'tool');
    assert.strictEqual(qr.parseUniversalQR('LR-012').type, 'tool');
    assert.strictEqual(qr.parseUniversalQR('{"empId":"BHLS-OR-M-002"}').type, 'employee');
    assert.strictEqual(qr.parseUniversalQR('{"toolCode":"PT-003"}').type, 'tool');
  }],

  ['routeQrForGate never puts worker ID into Challan Ref or Material Desc', () => {
    const parsed = qr.parseUniversalQR('ID: BHLS-OR-D-001\nName: Ramesh');
    const route = qr.routeQrForGate(parsed);
    assert.strictEqual(route.action, 'verify_worker_pass');
    assert.strictEqual(route.fill.empId, 'BHLS-OR-D-001');
    assert.strictEqual(route.fill.challanNo, undefined);
    assert.strictEqual(route.fill.desc, undefined);
  }],

  ['Public page allowlist permits hr-register.html and hr-verify.html without session', () => {
    assert.strictEqual(auth.isPublicPage('/BALSONS/hr-register.html?lang=hi'), true);
    assert.strictEqual(auth.isPublicPage('/BALSONS/hr-verify.html?id=BHLS-OR-M-001'), true);
    assert.strictEqual(auth.isPublicPage('/BALSONS/hr.html'), false);
    assert.strictEqual(auth.isPublicPage('/BALSONS/admin.html'), false);
  }],

  ['RBAC & Bridge ACL enforce strict isolation', () => {
    assert.strictEqual(auth.isRoleAllowed('hr', 'hr'), true);
    assert.strictEqual(auth.isRoleAllowed('hr', 'gate'), false);
    assert.strictEqual(auth.isRoleAllowed('admin', 'hr'), false);
    assert.strictEqual(auth.isRoleAllowed('store', 'admin'), true);
    assert.strictEqual(auth.canAccessBridgeChannel('hr', 'hr_to_gate'), true);
    assert.strictEqual(auth.canAccessBridgeChannel('hr', 'gate_to_store'), false);
    assert.strictEqual(auth.canAccessBridgeChannel('gate', 'store_to_hr'), false);
    assert.strictEqual(auth.canAccessBridgeChannel('admin', 'store_to_hr'), true);
  }],

  ['computeExpiryRadar aggregates canonical HR, Gate & Store expiries', () => {
    const radar = schema.computeExpiryRadar('2026-12-23', {
      employees: [
        schema.createEmployee({
          empId: 'BHLS-OR-M-001', name: 'Lead',
          compliance: { medicalExpiry: '2026-12-20', policeExpiry: '2026-12-28', certDue: '2027-01-05', idExpiry: '2027-01-20' }
        }),
        schema.createEmployee({
          empId: 'BHLS-OR-D-002', name: 'Exited Guy', status: 'EXITED',
          compliance: { medicalExpiry: '2026-12-01' } // EXITED must be ignored
        })
      ],
      challans: [
        schema.createChallan({ challanNo: 'BHLS-CHL-26-27-0001', type: 'Returnable', status: 'OPEN', dueDate: '2026-12-22' }),
        schema.createChallan({ challanNo: 'BHLS-CHL-26-27-0002', type: 'Returnable', status: 'CLOSED', dueDate: '2026-12-01' })
      ],
      tools: [
        schema.createTool({ toolCode: 'LR-001', name: 'Chain Block', tpiExpiry: '2026-12-29', calExpiry: '2027-01-18' })
      ]
    });
    assert.strictEqual(radar.expired.length, 2); // Lead medical + Challan 0001
    assert.strictEqual(radar.d7.length, 2);      // Lead police + LR-001 TPI
    assert.strictEqual(radar.d15.length, 1);     // Lead certDue
    assert.strictEqual(radar.d30.length, 2);     // Lead idExpiry + LR-001 calExpiry
  }]
];
