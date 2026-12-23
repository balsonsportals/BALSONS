'use strict';
const assert = require('assert');
const cfg = require('../js/core/config.js');
const storageMod = require('../js/core/storage.js');
const authMod = require('../js/core/auth.js');
const syncMod = require('../js/core/sync.js');

function makeMemStore() {
  const mem = {};
  const backend = {
    getItem: k => Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null,
    setItem: (k, v) => { mem[k] = String(v); },
    removeItem: k => { delete mem[k]; }
  };
  return storageMod.createStore(backend);
}

module.exports = [
  ['First-run Admin setup rejects 4-digit PIN and accepts 6-digit PIN', async () => {
    const store = makeMemStore();
    const auth = authMod.createAuthService(store);
    assert.strictEqual(auth.needsFirstRunSetup(), true);

    const bad = await auth.setupInitialAdmin('bhls.admin', '1234', 'Director');
    assert.strictEqual(bad.ok, false);
    assert.strictEqual(auth.needsFirstRunSetup(), true);

    const ok = await auth.setupInitialAdmin('bhls.admin', '849201', 'Director');
    assert.strictEqual(ok.ok, true);
    assert.strictEqual(ok.user.pinHash, undefined, 'Public user object must not leak pinHash');
    assert.strictEqual(auth.needsFirstRunSetup(), false);
  }],

  ['1-seat-per-dept policy updates existing seat & blocks duplicate usernames', async () => {
    const store = makeMemStore();
    const auth = authMod.createAuthService(store);
    await auth.setupInitialAdmin('bhls.admin', '849201');
    const login = await auth.verifyLocalLogin('bhls.admin', '849201');
    assert.strictEqual(login.ok, true);

    const r1 = await auth.upsertDepartmentUser(login.session, { role: 'gate', username: 'gate.main', pin6: '654321' });
    assert.strictEqual(r1.ok, true);
    const dup = await auth.upsertDepartmentUser(login.session, { role: 'store', username: 'gate.main', pin6: '112233' });
    assert.strictEqual(dup.ok, false);
    const r2 = await auth.upsertDepartmentUser(login.session, { role: 'gate', username: 'gate.new', pin6: '778899' });
    assert.strictEqual(r2.ok, true);
    const users = auth.listUsersPublic(login.session);
    assert.strictEqual(users.filter(u => u.role === 'gate').length, 1, 'Strictly 1 seat per dept');
    assert.strictEqual(users.find(u => u.role === 'gate').username, 'gate.new');
  }],

  ['Safe default view modes (never Admin-by-default) & lockout after 5 fails', async () => {
    const store = makeMemStore();
    const auth = authMod.createAuthService(store);
    await auth.setupInitialAdmin('bhls.admin', '849201');
    const adm = await auth.verifyLocalLogin('bhls.admin', '849201');
    await auth.upsertDepartmentUser(adm.session, { role: 'gate', username: 'gate.mgr', pin6: '607080' });
    await auth.upsertDepartmentUser(adm.session, { role: 'store', username: 'store.mgr', pin6: '908070' });
    auth.logout();

    const gLogin = await auth.verifyLocalLogin('gate.mgr', '607080');
    assert.strictEqual(gLogin.session.viewMode, 'guard');
    const sLogin = await auth.verifyLocalLogin('store.mgr', '908070');
    assert.strictEqual(sLogin.session.viewMode, 'storekeeper');

    for (let i = 0; i < 4; i++) {
      const f = await auth.verifyLocalLogin('gate.mgr', '000000', 1000);
      assert.strictEqual(f.ok, false);
      assert.strictEqual(f.locked, false);
    }
    const lock = await auth.verifyLocalLogin('gate.mgr', '000000', 1000);
    assert.strictEqual(lock.locked, true);
    const duringLock = await auth.verifyLocalLogin('gate.mgr', '607080', 5000);
    assert.strictEqual(duringLock.ok, false);
    assert.strictEqual(duringLock.locked, true);
  }],

  ['guardPage allows public HR routes & enforces propagated idleMinutes', async () => {
    const store = makeMemStore();
    store.set(cfg.STORAGE_KEYS.config, { idleMinutes: 5 });
    const auth = authMod.createAuthService(store);
    await auth.setupInitialAdmin('bhls.admin', '849201');
    assert.strictEqual(auth.guardPage('hr', '/BALSONS/hr-register.html?lang=or').allowed, true);
    assert.strictEqual(auth.guardPage('hr', '/BALSONS/hr-verify.html?id=BHLS-OR-M-001').allowed, true);
    assert.strictEqual(auth.guardPage('hr', '/BALSONS/hr.html').allowed, false);

    const login = await auth.verifyLocalLogin('bhls.admin', '849201', 100000);
    assert.strictEqual(login.session.idleMinutes, 5);
    assert.strictEqual(auth.guardPage('gate', '/BALSONS/gate.html', 100000 + 4 * 60000).allowed, true);
    assert.strictEqual(auth.guardPage('gate', '/BALSONS/gate.html', 100000 + 6 * 60000).allowed, false);
  }],

  ['Sync client uses text/plain (never no-cors), queues offline & flushes FIFO', async () => {
    const store = makeMemStore();
    let online = false;
    const seen = [];
    const fakeFetch = async (url, init) => {
      seen.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };
    const sync = syncMod.createSyncClient({ store, fetchFn: fakeFetch, isOnlineFn: () => online });

    const rOff = await sync.postJSON('https://example.com/exec', { action: 'ping', seq: 1 }, { queueIfOffline: true });
    assert.strictEqual(rOff.ok, false);
    assert.strictEqual(rOff.queued, true);
    assert.strictEqual(sync.getQueue().length, 1);

    online = true;
    const flushed = await sync.flushQueue();
    assert.strictEqual(flushed.sent, 1);
    assert.strictEqual(flushed.remaining, 0);
    assert.strictEqual(seen[0].init.headers['Content-Type'], 'text/plain;charset=utf-8');
    assert.strictEqual(seen[0].init.mode, undefined, 'Must not use blind no-cors mode');

    // Honest HTTP error handling
    const errSync = syncMod.createSyncClient({
      store,
      fetchFn: async () => ({ ok: false, status: 500, json: async () => ({}) }),
      isOnlineFn: () => true
    });
    const rErr = await errSync.postJSON('https://example.com/exec', { action: 'fail' });
    assert.strictEqual(rErr.ok, false);
    assert.strictEqual(rErr.status, 500);
  }],

  ['Regression: auth audit log capped at 500 & sync flushQueue blocks concurrent double-POST', async () => {
    const store = makeMemStore();
    const admSeed = store.defaults.admin();
    admSeed.audit = Array.from({ length: 505 }, (_, i) => ({ t: '2026-01-01', action: 'OLD_' + i }));
    store.set(cfg.STORAGE_KEYS.admin, admSeed);
    const auth = authMod.createAuthService(store);
    await auth.setupInitialAdmin('bhls.admin', '849201');
    const admAfter = store.get(cfg.STORAGE_KEYS.admin, null);
    assert.strictEqual(admAfter.audit.length, 500);
    assert.strictEqual(admAfter.audit[0].action, 'FIRST_RUN_SETUP');

    // Concurrent flushQueue re-entrancy guard
    const qStore = makeMemStore();
    let calls = 0;
    let release;
    const slowFetch = () => new Promise(resolve => {
      calls++;
      release = () => resolve({ ok: true, status: 200, json: async () => ({ ok: true }) });
    });
    const sync = syncMod.createSyncClient({ store: qStore, fetchFn: slowFetch, isOnlineFn: () => true });
    sync.enqueue({ url: 'https://example.com/exec', body: { action: 'x' } });
    const p1 = sync.flushQueue();
    const p2 = await sync.flushQueue();
    assert.strictEqual(p2.skipped, true);
    release();
    const r1 = await p1;
    assert.strictEqual(r1.sent, 1);
    assert.strictEqual(calls, 1, 'Queued item must never be double-POSTed');

    // syncToken auto-forwarding per target on both GET and POST
    const tStore = makeMemStore();
    tStore.set(cfg.STORAGE_KEYS.config, { syncTokens: { hr: 'hr_sec_99' } });
    const captured = [];
    const capFetch = async (url, init) => {
      captured.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };
    const tSync = syncMod.createSyncClient({ store: tStore, fetchFn: capFetch, isOnlineFn: () => true });
    await tSync.postJSON('https://example.com/hr', { action: 'syncAll' }, { target: 'hr' });
    await tSync.getJSON('https://example.com/hr', { action: 'getAll' }, { target: 'hr' });
    assert.strictEqual(JSON.parse(captured[0].init.body).syncToken, 'hr_sec_99');
    assert.strictEqual(captured[1].url.includes('syncToken=hr_sec_99'), true);

    // Expired session must NOT be revived by late touchSession()
    const exStore = makeMemStore();
    exStore.set(cfg.STORAGE_KEYS.config, { idleMinutes: 2 });
    const exAuth = authMod.createAuthService(exStore);
    await exAuth.setupInitialAdmin('bhls.admin', '849201');
    await exAuth.verifyLocalLogin('bhls.admin', '849201', 1000);
    assert.strictEqual(exAuth.touchSession(1000 + 3 * 60000), null, 'Expired session must clear instead of reviving');
    assert.strictEqual(exAuth.getSession(), null);

    // Permanent HTTP 400 error marks queued item deadLetter instead of retrying forever
    const dStore = makeMemStore();
    const dSync = syncMod.createSyncClient({
      store: dStore,
      fetchFn: async () => ({ ok: false, status: 400, json: async () => ({ ok: false, error: 'Bad request' }) }),
      isOnlineFn: () => true
    });
    dSync.enqueue({ url: 'https://example.com/exec', body: { action: 'bad' } });
    const dRes = await dSync.flushQueue();
    assert.strictEqual(dRes.deadLetter, 1);
    assert.strictEqual(dSync.getQueue()[0].deadLetter, true);
  }]
];
