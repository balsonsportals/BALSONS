/* Real Google Apps Script Mock Runtime Tests for all 4 Phase 2 Code.gs backends */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const assert = require('assert');

function createGasContext(filePath, initialProps) {
  const sheets = {};
  const props = Object.assign({}, initialProps || {});
  const emails = [];
  const folders = {};
  let seqId = 1;

  function makeFolder(name) {
    const id = 'FLD_' + (seqId++);
    const children = {};
    const files = [];
    const obj = {
      _name: name,
      _id: id,
      _children: children,
      _files: files,
      getId: () => id,
      getUrl: () => 'https://drive.google.com/drive/folders/' + id,
      getFoldersByName: n => {
        const list = children[n] ? [children[n]] : [];
        let idx = 0;
        return { hasNext: () => idx < list.length, next: () => list[idx++] };
      },
      createFolder: n => {
        const f = makeFolder(n);
        children[n] = f;
        return f;
      },
      getFolderById: targetId => folders[targetId],
      createFile: blob => {
        const fid = 'FILE_' + (seqId++);
        const f = {
          getId: () => fid,
          getName: () => blob.name,
          getUrl: () => 'https://drive.google.com/file/d/' + fid + '/view'
        };
        files.push(f);
        return f;
      }
    };
    folders[id] = obj;
    return obj;
  }

  const rootFolders = {};

  function makeSheet(name) {
    const data = []; // 0-indexed rows
    const sh = {
      _data: data,
      getLastRow: () => data.length,
      setFrozenRows: () => {},
      clearContents: () => { data.length = 0; },
      appendRow: row => { data.push(row.slice()); },
      getDataRange: () => ({
        getValues: () => data.map(r => r.slice())
      }),
      getRange: (r, c, nr = 1, nc = 1) => ({
        getValues: () => {
          const out = [];
          for (let i = 0; i < nr; i++) {
            const row = data[r - 1 + i] || [];
            out.push(Array.from({ length: nc }, (_, j) => row[c - 1 + j] ?? ''));
          }
          return out;
        },
        setValues: vals => {
          for (let i = 0; i < vals.length; i++) {
            while (data.length <= r - 1 + i) data.push([]);
            for (let j = 0; j < vals[i].length; j++) {
              data[r - 1 + i][c - 1 + j] = vals[i][j];
            }
          }
        },
        setValue: v => {
          while (data.length <= r - 1) data.push([]);
          data[r - 1][c - 1] = v;
        }
      })
    };
    sheets[name] = sh;
    return sh;
  }

  const ss = {
    getSheetByName: n => sheets[n] || null,
    insertSheet: n => makeSheet(n)
  };

  const sandbox = {
    console, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error,
    parseInt, parseFloat, isNaN,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: k => Object.prototype.hasOwnProperty.call(props, k) ? props[k] : null,
        setProperty: (k, v) => { props[k] = String(v); }
      })
    },
    DriveApp: {
      getFoldersByName: n => {
        const list = rootFolders[n] ? [rootFolders[n]] : [];
        let idx = 0;
        return { hasNext: () => idx < list.length, next: () => list[idx++] };
      },
      createFolder: n => { const f = makeFolder(n); rootFolders[n] = f; return f; },
      getFolderById: id => { if (!folders[id]) throw new Error('Folder not found: ' + id); return folders[id]; }
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, text) => Array.from(crypto.createHash('sha256').update(String(text), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
      getUuid: () => crypto.randomUUID(),
      base64Decode: b64 => Buffer.from(b64, 'base64'),
      newBlob: (bytes, mime, name) => ({ bytes, mime, name })
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: txt => ({
        _text: txt,
        setMimeType() { return this; },
        getContent() { return txt; }
      })
    },
    MailApp: {
      sendEmail: (to, subj, body) => emails.push({ to, subj, body })
    },
    LockService: {
      getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} })
    },
    ScriptApp: {
      WeekDay: { SUNDAY: 'SUNDAY' },
      getProjectTriggers: () => [],
      deleteTrigger: () => {},
      newTrigger: () => ({ timeBased: () => ({ everyDays: () => ({ atHour: () => ({ create: () => {} }) }), onWeekDay: () => ({ atHour: () => ({ create: () => {} }) }) }) })
    }
  };

  const ctx = vm.createContext(sandbox);
  const src = fs.readFileSync(filePath, 'utf8');
  new vm.Script(src, { filename: path.basename(filePath) }).runInContext(ctx);

  return {
    ctx, sheets, props, emails, rootFolders,
    get: params => JSON.parse(ctx.doGet({ parameter: params }).getContent()),
    post: body => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent())
  };
}

const BACKEND_DIR = path.resolve(__dirname, '../backend');

module.exports = [
  ['admin-db: setupFreshEnvironment() creates 4 fresh Vaults idempotently', () => {
    const gas = createGasContext(path.join(BACKEND_DIR, 'admin-db/Code.gs'));
    const r1 = gas.ctx.setupFreshEnvironment();
    const r2 = gas.ctx.setupFreshEnvironment();
    assert.strictEqual(r1.ok, true);
    assert.deepStrictEqual(Object.keys(r1.vaults).sort(), ['admin', 'gate', 'hr', 'store']);
    assert.strictEqual(Object.keys(r1.vaults.hr.subfolders).length, 5);
    assert.strictEqual(Object.keys(r1.vaults.gate.subfolders).length, 5);
    assert.strictEqual(Object.keys(r1.vaults.store.subfolders).length, 5);
    assert.strictEqual(Object.keys(r1.vaults.admin.subfolders).length, 4);
    assert.strictEqual(r1.vaults.hr.folderId, r2.vaults.hr.folderId, 'Idempotent re-run must reuse folders');
    assert.strictEqual(gas.props.ADMIN_ALERT_EMAIL, 'balsonsportals@gmail.com');
  }],

  ['admin-db: First-run Admin (6-digit), 1-seat-per-dept, lockout & tamper-evident Audit', () => {
    const gas = createGasContext(path.join(BACKEND_DIR, 'admin-db/Code.gs'));
    gas.ctx.setupAdminDatabase();
    assert.strictEqual(gas.get({ action: 'health' }).needsSetup, true);

    // Reject 4-digit PIN
    const bad4 = gas.post({ action: 'setupInitialAdmin', username: 'bhls.admin', pin6: '1111' });
    assert.strictEqual(bad4.ok, false);

    // Create Admin with 6-digit PIN
    const okInit = gas.post({ action: 'setupInitialAdmin', username: 'bhls.admin', pin6: '849201' });
    assert.strictEqual(okInit.ok, true);
    assert.strictEqual(gas.get({ action: 'health' }).needsSetup, false);

    // Login & receive serverToken
    const lg = gas.post({ action: 'login', username: 'bhls.admin', pin6: '849201' });
    assert.strictEqual(lg.ok, true);
    assert.ok(lg.serverToken.startsWith('tkn_'));

    // Create gate seat & test duplicate username conflict
    const g1 = gas.post({ action: 'upsertUser', token: lg.serverToken, role: 'gate', username: 'gate.main', pin6: '607080' });
    assert.strictEqual(g1.ok, true);
    const dup = gas.post({ action: 'upsertUser', token: lg.serverToken, role: 'store', username: 'gate.main', pin6: '908070' });
    assert.strictEqual(dup.ok, false);
    const list = gas.get({ action: 'listUsers', token: lg.serverToken });
    assert.strictEqual(list.users.length, 2);
    assert.strictEqual(list.users[0].pinHash, undefined, 'Must never expose pinHash');

    // Bridge ACL + sanitization check
    const gLogin = gas.post({ action: 'login', username: 'gate.main', pin6: '607080' });
    const denied = gas.post({ action: 'pushBridge', token: gLogin.serverToken, channel: 'store_to_hr', items: [] });
    assert.strictEqual(denied.ok, false);
    const hrPush = gas.post({
      action: 'pushBridge', token: lg.serverToken, channel: 'hr_to_gate', replace: true,
      items: [{ empId: 'bhls-or-d-001', name: 'Ramesh', dept: 'Welding', status: 'Terminated', salary: 99999, aadhaar: '1234' }]
    });
    assert.strictEqual(hrPush.ok, true);
    const pulled = gas.get({ action: 'pullBridge', token: gLogin.serverToken });
    assert.strictEqual(pulled.bridge.hr_to_gate[0].status, 'EXITED');
    assert.strictEqual(pulled.bridge.hr_to_gate[0].salary, undefined);
    assert.strictEqual(pulled.bridge.hr_to_gate[0].aadhaar, undefined);

    // Audit chain intact even if Google Sheets auto-parses timestamp into Date object
    const okChain = gas.get({ action: 'verifyAuditChain', token: lg.serverToken });
    assert.strictEqual(okChain.intact, true);
    const savedTs = gas.sheets.Audit_Log._data[1][1];
    gas.sheets.Audit_Log._data[1][1] = new Date(String(savedTs).replace(/^'/, ''));
    assert.strictEqual(gas.get({ action: 'verifyAuditChain', token: lg.serverToken }).intact, true, 'Must stay intact with Sheets Date coercion');
    gas.sheets.Audit_Log._data[1][5] = 'TAMPERED_DETAIL';
    const brokenChain = gas.get({ action: 'verifyAuditChain', token: lg.serverToken });
    assert.strictEqual(brokenChain.intact, false);
    assert.strictEqual(brokenChain.brokenAtSeq, 1);

    // Logout revokes token
    gas.post({ action: 'logout', token: lg.serverToken });
    assert.strictEqual(gas.get({ action: 'listUsers', token: lg.serverToken }).ok, false);

    // MIME allowlist rejects HTML/SVG uploads; allows PNG/JPEG/PDF
    const lg2 = gas.post({ action: 'login', username: 'bhls.admin', pin6: '849201' });
    const badMime = gas.post({ action: 'uploadVaultFile', token: lg2.serverToken, role: 'admin', fileName: 'evil.svg', base64: 'data:image/svg+xml;base64,PHN2Zz4=' });
    assert.strictEqual(badMime.ok, false);
    const okMime = gas.post({ action: 'uploadVaultFile', token: lg2.serverToken, role: 'admin', fileName: 'sig.png', base64: 'data:image/png;base64,iVBORw0KGgo=' });
    assert.strictEqual(okMime.ok, true);

    // Resetting Gate 6-digit PIN or disabling seat immediately revokes active Gate session (even without username)
    const gSess = gas.post({ action: 'login', username: 'gate.main', pin6: '607080' });
    assert.strictEqual(gas.get({ action: 'pullBridge', token: gSess.serverToken }).ok, true);
    const rst = gas.post({ action: 'resetUserPin', token: lg2.serverToken, role: 'gate', pin6: '777888' });
    assert.strictEqual(rst.ok, true);
    assert.strictEqual(gas.get({ action: 'pullBridge', token: gSess.serverToken }).ok, false, 'Old token must be revoked after PIN reset');

    // Admin self-update preserves caller's own token while revoking other Admin sessions
    const admOther = gas.post({ action: 'login', username: 'bhls.admin', pin6: '849201' });
    const selfUpd = gas.post({ action: 'upsertUser', token: lg2.serverToken, role: 'admin', username: 'bhls.director', pin6: '556677' });
    assert.strictEqual(selfUpd.ok, true);
    assert.strictEqual(gas.get({ action: 'listUsers', token: lg2.serverToken }).ok, true, 'Admin caller token must survive self-update');
    assert.strictEqual(gas.get({ action: 'listUsers', token: admOther.serverToken }).ok, false, 'Other Admin sessions must be revoked');

    // Formula detail neutralized in Audit_Log sheet AND chain stays intact
    const gasF = createGasContext(path.join(BACKEND_DIR, 'admin-db/Code.gs'));
    gasF.ctx.setupAdminDatabase();
    gasF.ctx.appendAudit_('tester', 'admin', 'TEST_FORMULA', '=SUM(A1:A9)');
    const cell = gasF.sheets.Audit_Log._data[1][5];
    assert.strictEqual(cell.startsWith("'="), true, 'Formula detail must be neutralized in sheet');
    assert.strictEqual(gasF.ctx.verifyAuditChain_().intact, true, 'Chain must stay intact after formula neutralization');
  }],

  ['hr-db: public registration, zero-PII verifyEmployee & lockedMonths persistence', () => {
    const gas = createGasContext(path.join(BACKEND_DIR, 'hr-db/Code.gs'), { SYNC_TOKEN: 'hr_tok_test' });
    gas.ctx.setupHrDatabase();

    // Unauthorized read blocked
    assert.strictEqual(gas.get({ action: 'getAll' }).ok, false);

    // Public self-registration succeeds without token
    const reg = gas.post({
      action: 'submit_registration',
      registration: { regId: 'REG-1', name: 'Suresh', phone: '9999900000', attachments: { aadhaar: 'data:image/jpeg;base64,/9j/4AAQ' } }
    });
    assert.strictEqual(reg.ok, true);

    // Sync employees + lockedMonths
    const sy = gas.post({
      action: 'syncAll', syncToken: 'hr_tok_test',
      data: {
        employees: [{ empId: 'BHLS-OR-M-001', name: 'Lead Eng', category: 'Monthly Basis', dept: 'Site', status: 'ACTIVE', kyc: { aadhaar: '9999' }, compensation: { basic: 35000 } }],
        lockedMonths: { '2026-12': true }
      }
    });
    assert.strictEqual(sy.ok, true);
    const all = gas.get({ action: 'getAll', syncToken: 'hr_tok_test' });
    assert.strictEqual(all.lockedMonths['2026-12'], true, 'Payroll lock must persist in Payroll_Locks tab');

    // Public minimal verifyEmployee exposes ZERO PII
    const ver = gas.get({ action: 'verifyEmployee', id: 'BHLS-OR-M-001' });
    assert.strictEqual(ver.ok, true);
    assert.strictEqual(ver.employee.kyc, undefined);
    assert.strictEqual(ver.employee.compensation, undefined);
    assert.strictEqual(ver.employee.phone, undefined);

    // Partial syncAll (only lockedMonths) must NOT wipe Employees tab!
    const partial = gas.post({ action: 'syncAll', syncToken: 'hr_tok_test', data: { lockedMonths: { '2026-12': true, '2027-01': true } } });
    assert.strictEqual(partial.ok, true);
    const afterPartial = gas.get({ action: 'getAll', syncToken: 'hr_tok_test' });
    assert.strictEqual(afterPartial.employees.length, 1, 'Employees must survive partial lockedMonths sync');
    assert.strictEqual(afterPartial.lockedMonths['2027-01'], true);
  }],

  ['gate-db: auth guard, syncAll & getOverdueSummary', () => {
    const gas = createGasContext(path.join(BACKEND_DIR, 'gate-db/Code.gs'), { SYNC_TOKEN: 'gt_tok_test' });
    gas.ctx.setupGateDatabase();
    assert.strictEqual(gas.get({ action: 'getAll' }).ok, false);
    const sy = gas.post({
      action: 'syncAll', syncToken: 'gt_tok_test',
      data: {
        challans: [
          { challanNo: 'BHLS-CHL-26-27-0001', type: 'Returnable', status: 'OPEN', dueDate: '2020-01-01' },
          { challanNo: 'BHLS-CHL-26-27-0002', type: 'Returnable', status: 'CLOSED', dueDate: '2020-01-01' }
        ],
        inward: [{ ref: 'IN-0001', desc: '50T Jack', tpiDue: '2020-01-01' }]
      }
    });
    assert.strictEqual(sy.ok, true);
    const ov = gas.get({ action: 'getOverdueSummary', syncToken: 'gt_tok_test' });
    assert.strictEqual(ov.overdueChallans.length, 1);
    assert.strictEqual(ov.inwardTpiAlerts.length, 1);

    // Partial syncAll (only visitors) must NOT wipe Challans or Inward!
    gas.post({ action: 'syncAll', syncToken: 'gt_tok_test', data: { visitors: [{ passNo: 'VIS-001', name: 'Guest' }] } });
    const afterPartial = gas.get({ action: 'getAll', syncToken: 'gt_tok_test' });
    assert.strictEqual(afterPartial.challans.length, 2, 'Challans must survive partial visitors sync');
    assert.strictEqual(afterPartial.inward.length, 1, 'Inward must survive partial visitors sync');
    assert.strictEqual(afterPartial.visitors.length, 1);
  }],

  ['store-db: syncMerge keeps newer timestamp & sendDailyStoreAlerts emails', () => {
    const gas = createGasContext(path.join(BACKEND_DIR, 'store-db/Code.gs'), { SYNC_TOKEN: 'st_tok_test' });
    gas.ctx.setupStoreDatabase();
    assert.strictEqual(gas.get({ action: 'getAll' }).ok, false);

    // Newer tool lands first
    gas.post({
      action: 'syncMerge', syncToken: 'st_tok_test',
      data: {
        tools: [{ toolCode: 'HF-001', name: 'Socket Wrench NEW', qty: 5, minPar: 10, tpiExpiry: '2020-01-01', updatedAt: '2026-12-23T10:00:00Z' }],
        loans: [{ loanId: 'LN-1', toolCode: 'HF-001', empId: 'BHLS-OR-D-001', status: 'ISSUED', updatedAt: '2026-12-23T10:00:00Z' }]
      }
    });
    // Older update arrives later -> must NOT overwrite newer
    gas.post({
      action: 'syncMerge', syncToken: 'st_tok_test',
      data: {
        tools: [{ toolCode: 'HF-001', name: 'Socket Wrench STALE', qty: 1, updatedAt: '2026-12-20T10:00:00Z' }]
      }
    });
    const all = gas.get({ action: 'getAll', syncToken: 'st_tok_test' });
    assert.strictEqual(all.tools[0].name, 'Socket Wrench NEW');
    assert.strictEqual(all.tools[0].qty, 5);

    // Store alert checks BOTH tpiExpiry and calExpiry independently
    gas.post({
      action: 'syncMerge', syncToken: 'st_tok_test',
      data: {
        tools: [{ toolCode: 'MT-009', name: 'Torque Wrench', qty: 2, tpiExpiry: '2029-01-01', calExpiry: '2020-01-01', updatedAt: '2026-12-23T10:00:00Z' }]
      }
    });
    const al = gas.ctx.sendDailyStoreAlerts();
    assert.strictEqual(al.tpiAlerts, 2, 'Must flag BOTH HF-001 TPI and MT-009 expired calibration');
    assert.strictEqual(al.lowStock, 1);
    assert.strictEqual(gas.emails.length, 1);
    assert.strictEqual(gas.emails[0].to, 'balsonsportals@gmail.com');

    // MIME allowlist rejects HTML upload on Store
    const badSt = gas.post({ action: 'uploadStoreDoc', syncToken: 'st_tok_test', toolCode: 'MT-009', fileName: 'x.html', base64: 'data:text/html;base64,PGgxPg==' });
    assert.strictEqual(badSt.ok, false);
  }]
];
