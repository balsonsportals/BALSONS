/* Phase 7 Tests: vault.js, bridge.js, portal wiring & end-to-end closed loops */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const V27 = path.resolve(__dirname, '..');
const cfg = require(path.join(V27, 'js/core/config.js'));
const schema = require(path.join(V27, 'js/core/schema.js'));
const storageMod = require(path.join(V27, 'js/core/storage.js'));
const syncMod = require(path.join(V27, 'js/core/sync.js'));
const vaultMod = require(path.join(V27, 'js/core/vault.js'));
const bridgeMod = require(path.join(V27, 'js/modules/bridge.js'));

function makeMemStore() {
  const data = {};
  return storageMod.createStore({
    getItem: k => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: k => { delete data[k]; },
    key: i => Object.keys(data)[i] || null,
    get length() { return Object.keys(data).length; }
  });
}

module.exports = [
  ['vault.js: MIME allowlist, size limits, exact Code.gs actions & offline queue', async () => {
    const store = makeMemStore();
    store.set(cfg.STORAGE_KEYS.config, {
      endpoints: { admin: 'https://example.com/adm', hr: 'https://example.com/hr', gate: 'https://example.com/gate', store: 'https://example.com/store' },
      syncTokens: { admin: 'ta', hr: 'th', gate: 'tg', store: 'ts' }
    });
    store.set(cfg.STORAGE_KEYS.session, { username: 'store.mgr', role: 'store', serverToken: 's1' });

    const seen = [];
    const onlineSync = syncMod.createSyncClient({
      store,
      isOnlineFn: () => true,
      fetchFn: async (url, init) => {
        seen.push({ url, body: JSON.parse(init.body) });
        return { ok: true, json: async () => ({ ok: true, fileId: 'F1', fileName: 'TPI_01.jpg', viewUrl: 'https://drive.google.com/file/d/F1' }) };
      }
    });
    const vault = vaultMod.createVaultClient({ store, sync: onlineSync });

    // Reject SVG/HTML
    const bad = await vault.uploadFile({ role: 'store', fileName: 'x.svg', base64: 'data:image/svg+xml;base64,PHN2Zz4=' });
    assert.strictEqual(bad.ok, false);

    // Store upload maps to uploadStoreDoc and registers in vaultDocs
    const ok = await vault.uploadFile({ role: 'store', subfolderName: '01_TPI_Certificates', toolCode: 'LR-001', fileName: 'cert.jpg', category: 'TPI Certificate', base64: 'data:image/jpeg;base64,/9j/4AAQ' });
    assert.strictEqual(ok.ok, true);
    assert.strictEqual(seen[0].url, 'https://example.com/store');
    assert.strictEqual(seen[0].body.action, 'uploadStoreDoc');
    assert.strictEqual(seen[0].body.toolCode, 'LR-001');
    const adm = store.get(cfg.STORAGE_KEYS.admin, {});
    assert.strictEqual(adm.vaultDocs.length, 1);

    // Gate upload maps to uploadGatePhoto
    await vault.uploadFile({ role: 'gate', ref: 'IN-0001', fileName: 'gate.png', base64: 'data:image/png;base64,iVBORw0K' });
    assert.strictEqual(seen[1].body.action, 'uploadGatePhoto');
    assert.strictEqual(seen[1].body.ref, 'IN-0001');

    // HR upload routes through admin-db uploadVaultFile with role='hr'
    await vault.uploadFile({ role: 'hr', refId: 'BHLS-OR-M-001', fileName: 'doc.pdf', base64: 'data:application/pdf;base64,JVBERi0=' });
    assert.strictEqual(seen[2].body.action, 'uploadVaultFile');
    assert.strictEqual(seen[2].body.role, 'hr');

    // Offline queues cleanly
    const offSync = syncMod.createSyncClient({ store, isOnlineFn: () => false });
    const offVault = vaultMod.createVaultClient({ store, sync: offSync });
    const qRes = await offVault.uploadFile({ role: 'gate', ref: 'IN-0002', fileName: 'off.jpg', base64: 'data:image/jpeg;base64,/9j/4AAQ' });
    assert.strictEqual(qRes.queued, true);
    assert.strictEqual(offSync.getQueue().length, 1);
  }],

  ['Closed-loop Bridge: HR->Gate (zero PII), Store->Gate->Store, Store->HR HOLD_EXIT & ACLs', () => {
    const store = makeMemStore();
    const api = bridgeMod.createBridgeApi(store);

    // 1. HR -> Gate sanitizes PII
    const emp = schema.createEmployee({
      empId: 'BHLS-OR-M-001', name: 'Asha Devi', dept: 'Rigging & Crane', status: 'ACTIVE',
      phone: '9999988888', kyc: { aadhaar: '123456789012', pan: 'ABCDE1234F', bankAcc: '111222333' },
      compensation: { basic: 25000 }, compliance: { idExpiry: '2026-12-30' }
    });
    const pushed = api.syncHrToGate([emp]);
    assert.strictEqual(pushed.length, 1);
    assert.strictEqual(pushed[0].aadhaar, undefined);
    assert.strictEqual(pushed[0].phone, undefined);
    assert.strictEqual(pushed[0].compensation, undefined);
    assert.strictEqual(pushed[0].status, 'ACTIVE');

    // 2. Store -> Gate -> Store pass cycle
    const pass = api.publishStoreGatePass({ passId: 'GP-101', toolCode: 'LR-001', toolName: 'Chain Block 5T', qty: 2, issuedTo: 'Asha Devi' });
    assert.strictEqual(pass.status, 'PENDING_GATE');
    const closed = api.closeStoreGatePass('GP-101', 'BHLS-CHL-26-27-0001');
    assert.strictEqual(closed.challanNo, 'BHLS-CHL-26-27-0001');
    assert.strictEqual(closed.acknowledged, false);
    assert.strictEqual(api.acknowledgeGateReturn('GP-101'), true);
    assert.strictEqual(api.loadBridge().gate_to_store[0].acknowledged, true);

    // 3. Store -> HR HOLD_EXIT cycle
    const ln = schema.createCustodyLoan({ loanId: 'LN-9', toolCode: 'LR-001', qty: 1, empId: 'BHLS-OR-M-001', holderName: 'Asha Devi', status: 'ISSUED' });
    const holds1 = api.syncStoreToHr([ln]);
    assert.strictEqual(holds1.length, 1);
    assert.strictEqual(holds1[0].status, 'HOLD_EXIT');
    const holds2 = api.syncStoreToHr([{ ...ln, status: 'RETURNED' }]);
    assert.strictEqual(holds2.length, 0);

    // 4. ACL enforcement
    assert.strictEqual(api.getAccessibleChannels('gate').includes('store_to_hr'), false);
    assert.strictEqual(api.getAccessibleChannels('hr').includes('store_to_gate'), false);
    assert.strictEqual(api.getAccessibleChannels('admin').length, 4);

    // 5. All -> Admin Expiry Radar
    const radar = schema.computeExpiryRadar('2026-12-23', {
      employees: [emp],
      challans: [schema.createChallan({ challanNo: 'BHLS-CHL-26-27-0001', type: 'Returnable', dueDate: '2026-12-20', items: [{ desc: 'Sling', qty: 1, recBack: 0 }] })],
      inward: [],
      tools: [schema.createTool({ toolCode: 'LR-001', name: 'Chain Block', certReq: true, calExpiry: '2026-12-28' })]
    });
    assert.strictEqual(radar.expired.length, 1);
    assert.strictEqual(radar.d7.length, 2);
  }],

  ['Portal wiring: all 4 authenticated portals load vault.js + bridge.js; public pages do not', () => {
    const vJs = fs.readFileSync(path.join(V27, 'js/core/vault.js'), 'utf8');
    const bJs = fs.readFileSync(path.join(V27, 'js/modules/bridge.js'), 'utf8');
    new vm.Script(vJs, { filename: 'vault.js' });
    new vm.Script(bJs, { filename: 'bridge.js' });
    assert.strictEqual(/no-cors|data:image\/|https?:\/\//i.test(bJs), false, 'bridge.js must have zero no-cors/Base64/CDN');
    assert.strictEqual(/no-cors/.test(vJs), false, 'vault.js must have zero no-cors');

    for (const p of ['admin.html', 'hr.html', 'gate.html', 'store.html']) {
      const html = fs.readFileSync(path.join(V27, p), 'utf8');
      assert.strictEqual(html.includes('./js/core/vault.js'), true, p + ' must load vault.js');
      assert.strictEqual(html.includes('./js/modules/bridge.js'), true, p + ' must load bridge.js');
      assert.strictEqual(html.includes('./js/core/qr.js'), true, p + ' must load qr.js');
    }
    for (const pub of ['index.html', 'hr-register.html', 'hr-verify.html']) {
      const html = fs.readFileSync(path.join(V27, pub), 'utf8');
      assert.strictEqual(html.includes('bridge.js'), false, pub + ' must NOT load Control Dock bridge.js');
    }

    // Verify serverToken fix in gate.js & store.js
    const gateJs = fs.readFileSync(path.join(V27, 'js/modules/gate.js'), 'utf8');
    const storeJs = fs.readFileSync(path.join(V27, 'js/modules/store.js'), 'utf8');
    assert.strictEqual(gateJs.includes('srv.serverToken'), true, 'gate.js must read srv.serverToken');
    assert.strictEqual(storeJs.includes('srv.serverToken'), true, 'store.js must read srv.serverToken');
  }]
];
