/**
 * BALSONS Enterprise Command Portal v2027 — Admin Master DB & Security Hub (Code.gs)
 * Google Account: balsonsportals@gmail.com
 *
 * Features:
 *   - One-click setupFreshEnvironment() creating 4 NEW isolated Drive Vaults & subfolders
 *   - First-run Admin setup (Username + 6-Digit PIN, zero hardcoded defaults)
 *   - Strictly 1 user seat per department (admin, hr, gate, store)
 *   - Salted SHA-256 PIN verification, timing-safe compare, per-username lockout
 *   - Hash-chained tamper-evident Audit_Log + verifyAuditChain()
 *   - Role-scoped Cross-Portal Bridge (strips sensitive HR fields)
 *   - Direct Drive Vault upload, Daily Digest email, Weekly JSON backup
 *
 * Deploy as Web App: Execute as "Me", Who has access "Anyone".
 * Optional Script Properties: ADMIN_ALERT_EMAIL, ADMIN_SECRET
 */

var BHLS_ROLES = ['admin', 'hr', 'gate', 'store'];
var BHLS_BRIDGE_ACL = {
  admin: ['hr_to_gate', 'store_to_gate', 'gate_to_store', 'store_to_hr'],
  hr: ['hr_to_gate', 'store_to_hr'],
  gate: ['hr_to_gate', 'store_to_gate', 'gate_to_store'],
  store: ['store_to_gate', 'gate_to_store', 'store_to_hr']
};

var BHLS_VAULT_BLUEPRINT = {
  hr: {
    name: 'BALSONS_v2027_HR_Vault',
    subfolders: [
      '01_Monthly_Basis_Employees',
      '02_Daily_Wages_Employees',
      '03_Contract_Employees',
      '04_Pending_Registrations',
      '05_Compliance_and_Audits'
    ]
  },
  gate: {
    name: 'BALSONS_v2027_Gate_Vault',
    subfolders: [
      '01_Returnable_Challans_v4',
      '02_Material_Inward_Logs',
      '03_Material_Outward_Logs',
      '04_EWay_Bills_and_Photos',
      '05_Daily_Gate_Reports'
    ]
  },
  store: {
    name: 'BALSONS_v2027_Store_Vault',
    subfolders: [
      '01_TPI_Certificates',
      '02_Calibration_Reports',
      '03_Issue_and_Return_Slips',
      '04_Tool_QR_Label_Sheets',
      '05_Store_Stock_Audits'
    ]
  },
  admin: {
    name: 'BALSONS_v2027_Admin_Vault',
    subfolders: [
      '01_Security_Audit_Logs',
      '02_Database_Backups',
      '03_Policy_and_Compliance',
      '04_Executive_Summaries'
    ]
  }
};

var PIN_REGEX_6 = /^\d{6}$/;
var USERNAME_REGEX = /^[a-z0-9][a-z0-9._-]{2,31}$/;
var MAX_LOGIN_ATTEMPTS = 5;
var LOCKOUT_MS = 30000;
var SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours hard cap
var ALLOWED_UPLOAD_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getProps_() { return PropertiesService.getScriptProperties(); }
function getSS_() { return SpreadsheetApp.getActiveSpreadsheet(); }

function getOrCreateSheet_(name, headers) {
  var ss = getSS_();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (headers && headers.length) {
      sh.getRange(1, 1, 1, headers.length).setValues([headers]);
      sh.setFrozenRows(1);
    }
  } else if (sh.getLastRow() === 0 && headers && headers.length) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function setupAdminDatabase() {
  getOrCreateSheet_('Users', ['username', 'displayName', 'role', 'pinHash', 'pinSalt', 'active', 'mustChangePin', 'updatedAt', 'updatedBy']);
  getOrCreateSheet_('Policy', ['key', 'value', 'updatedAt']);
  getOrCreateSheet_('Bridge', ['channel', 'payloadJson', 'updatedAt', 'updatedBy']);
  getOrCreateSheet_('Vault_Docs', ['id', 'mod', 'title', 'category', 'ref', 'url', 'expiry', 'uploadedBy', 'note', 'createdAt']);
  getOrCreateSheet_('Sessions', ['token', 'username', 'role', 'issuedAt', 'expiresAt', 'active']);
  getOrCreateSheet_('Lockouts', ['username', 'fails', 'untilMs']);
  getOrCreateSheet_('Audit_Log', ['seq', 'timestamp', 'username', 'role', 'action', 'detail', 'prevHash', 'hash']);

  var props = getProps_();
  if (!props.getProperty('ADMIN_ALERT_EMAIL')) {
    props.setProperty('ADMIN_ALERT_EMAIL', 'balsonsportals@gmail.com');
  }
  if (!getPolicyVal_('idleMinutes')) {
    setPolicyVal_('idleMinutes', '15');
  }
  return { ok: true, message: 'Admin Master DB tabs initialized.' };
}

function getOrCreateRootFolder_(name) {
  var it = DriveApp.getFoldersByName(name);
  return it.hasNext() ? it.next() : DriveApp.createFolder(name);
}

function getOrCreateChildFolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

/**
 * One-click idempotent setup creating ALL 4 fresh v2027 Drive Vault folders + subfolders
 * under balsonsportals@gmail.com (never touches legacy v3.0 folders).
 */
function setupFreshEnvironment() {
  setupAdminDatabase();
  var rootContainer = getOrCreateRootFolder_('BALSONS_PORTALS_v2027_ROOT');
  var vaults = {};
  var props = getProps_();

  Object.keys(BHLS_VAULT_BLUEPRINT).forEach(function (roleKey) {
    var bp = BHLS_VAULT_BLUEPRINT[roleKey];
    var f = getOrCreateChildFolder_(rootContainer, bp.name);
    var subs = {};
    bp.subfolders.forEach(function (sn) {
      var sf = getOrCreateChildFolder_(f, sn);
      subs[sn] = { id: sf.getId(), url: sf.getUrl() };
    });
    vaults[roleKey] = {
      folderId: f.getId(),
      url: f.getUrl(),
      name: bp.name,
      subfolders: subs
    };
    props.setProperty('VAULT_' + roleKey.toUpperCase() + '_ID', f.getId());
  });

  setPolicyVal_('vaultsJson', JSON.stringify(vaults));
  appendAudit_('system', 'admin', 'FRESH_ENV_SETUP', 'Created/verified 4 fresh v2027 Drive Vaults');
  return { ok: true, rootFolderId: rootContainer.getId(), rootUrl: rootContainer.getUrl(), vaults: vaults };
}

function setupEnterpriseTriggers() {
  var existing = ScriptApp.getProjectTriggers();
  existing.forEach(function (t) {
    var fn = t.getHandlerFunction();
    if (fn === 'runDigestInternal' || fn === 'runBackupInternal') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('runDigestInternal').timeBased().everyDays(1).atHour(8).create();
  ScriptApp.newTrigger('runBackupInternal').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(23).create();
  appendAudit_('system', 'admin', 'TRIGGERS_SETUP', 'Daily 08:00 digest & Sunday 23:00 weekly backup scheduled');
  return { ok: true };
}

// ---------- Crypto & Helpers ----------
function bytesToHex_(bytes) {
  return bytes.map(function (b) {
    var v = (b < 0 ? b + 256 : b);
    return (v < 16 ? '0' : '') + v.toString(16);
  }).join('');
}

function sha256Hex_(text) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text), Utilities.Charset.UTF_8);
  return bytesToHex_(raw);
}

function randomHex_() {
  return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
}

function hashPin6_(pin, salt) {
  return sha256Hex_('BALSONS_V27|' + String(salt) + '|' + String(pin));
}

function timingSafeEq_(a, b) {
  var sa = String(a || ''), sb = String(b || '');
  if (sa.length !== sb.length) return false;
  var diff = 0;
  for (var i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}

function normUser_(u) { return String(u || '').trim().toLowerCase(); }
function sanitizeName_(s) { return String(s || 'FILE').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80); }

// ---------- Policy Store ----------
function getPolicyVal_(key) {
  var sh = getOrCreateSheet_('Policy', ['key', 'value', 'updatedAt']);
  var rows = sh.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(key)) return String(rows[i][1]);
  }
  return '';
}

function setPolicyVal_(key, value) {
  var sh = getOrCreateSheet_('Policy', ['key', 'value', 'updatedAt']);
  var rows = sh.getDataRange().getValues();
  var now = new Date().toISOString();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(key)) {
      sh.getRange(i + 1, 2, 1, 2).setValues([[String(value), now]]);
      return;
    }
  }
  sh.appendRow([String(key), String(value), now]);
}

// ---------- Hash-Chained Audit Log ----------
function safeSheetCell_(val) {
  var s = String(val == null ? '' : val);
  return (s && /^\s*[=+\-@\t\r]/.test(s)) ? ("'" + s) : s;
}

function appendAudit_(username, role, action, detail) {
  var sh = getOrCreateSheet_('Audit_Log', ['seq', 'timestamp', 'username', 'role', 'action', 'detail', 'prevHash', 'hash']);
  var lastRow = sh.getLastRow();
  var seq = 1;
  var prevHash = 'GENESIS';
  if (lastRow >= 2) {
    var prev = sh.getRange(lastRow, 1, 1, 8).getValues()[0];
    seq = Number(prev[0] || 0) + 1;
    prevHash = normAuditCell_(prev[7] || 'GENESIS');
  }
  var ts = new Date().toISOString();
  var u = String(username || '');
  var r = String(role || '');
  var a = String(action || '');
  var d = String(detail || '').slice(0, 300);
  var hash = sha256Hex_(prevHash + '|' + seq + '|' + ts + '|' + u + '|' + r + '|' + a + '|' + d);
  sh.appendRow([seq, "'" + ts, safeSheetCell_(u), safeSheetCell_(r), safeSheetCell_(a), safeSheetCell_(d), prevHash, hash]);
  return { seq: seq, hash: hash };
}

function normAuditCell_(val) {
  if (val instanceof Date) return val.toISOString();
  var s = String(val == null ? '' : val);
  return s.charAt(0) === "'" ? s.slice(1) : s;
}

function verifyAuditChain_() {
  var sh = getOrCreateSheet_('Audit_Log', ['seq', 'timestamp', 'username', 'role', 'action', 'detail', 'prevHash', 'hash']);
  var rows = sh.getDataRange().getValues();
  var expectedPrev = 'GENESIS';
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    var seq = Number(r[0]);
    var ts = normAuditCell_(r[1]);
    var u = normAuditCell_(r[2]);
    var role = normAuditCell_(r[3]);
    var action = normAuditCell_(r[4]);
    var detail = normAuditCell_(r[5]);
    var prevHash = normAuditCell_(r[6]);
    var storedHash = normAuditCell_(r[7]);
    if (prevHash !== expectedPrev) {
      return { ok: true, intact: false, rows: rows.length - 1, brokenAtSeq: seq, reason: 'prevHash mismatch' };
    }
    var recomputed = sha256Hex_(prevHash + '|' + seq + '|' + ts + '|' + u + '|' + role + '|' + action + '|' + detail);
    if (recomputed !== storedHash) {
      return { ok: true, intact: false, rows: rows.length - 1, brokenAtSeq: seq, reason: 'hash mismatch' };
    }
    expectedPrev = storedHash;
  }
  return { ok: true, intact: true, rows: Math.max(0, rows.length - 1) };
}

// ---------- Users (Strictly 1 Seat per Dept, 6-Digit PIN) ----------
function readUsers_() {
  var sh = getOrCreateSheet_('Users', ['username', 'displayName', 'role', 'pinHash', 'pinSalt', 'active', 'mustChangePin', 'updatedAt', 'updatedBy']);
  var rows = sh.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (!r[0]) continue;
    out.push({
      rowIdx: i + 1,
      username: normUser_(r[0]),
      displayName: String(r[1] || ''),
      role: String(r[2] || '').toLowerCase(),
      pinHash: String(r[3] || ''),
      pinSalt: String(r[4] || ''),
      active: String(r[5]) !== 'false' && r[5] !== false,
      mustChangePin: String(r[6]) === 'true' || r[6] === true,
      updatedAt: String(r[7] || ''),
      updatedBy: String(r[8] || '')
    });
  }
  return out;
}

function publicUser_(u) {
  return {
    username: u.username,
    displayName: u.displayName,
    role: u.role,
    active: !!u.active,
    mustChangePin: !!u.mustChangePin,
    updatedAt: u.updatedAt,
    updatedBy: u.updatedBy
  };
}

function needsSetup_() {
  var users = readUsers_();
  for (var i = 0; i < users.length; i++) {
    if (users[i].role === 'admin' && users[i].active) return false;
  }
  return true;
}

// ---------- Lockouts & Sessions ----------
function getLockout_(username) {
  var sh = getOrCreateSheet_('Lockouts', ['username', 'fails', 'untilMs']);
  var rows = sh.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (normUser_(rows[i][0]) === username) {
      return { rowIdx: i + 1, fails: Number(rows[i][1] || 0), untilMs: Number(rows[i][2] || 0) };
    }
  }
  return { rowIdx: -1, fails: 0, untilMs: 0 };
}

function setLockout_(username, fails, untilMs) {
  var sh = getOrCreateSheet_('Lockouts', ['username', 'fails', 'untilMs']);
  var lk = getLockout_(username);
  if (lk.rowIdx > 0) sh.getRange(lk.rowIdx, 2, 1, 2).setValues([[fails, untilMs]]);
  else sh.appendRow([username, fails, untilMs]);
}

function createSession_(user) {
  var token = 'tkn_' + randomHex_();
  var now = Date.now();
  var sh = getOrCreateSheet_('Sessions', ['token', 'username', 'role', 'issuedAt', 'expiresAt', 'active']);
  // Prune old expired/inactive rows opportunistically when sheet exceeds 200 rows
  if (sh.getLastRow() > 200) {
    var rows = sh.getDataRange().getValues();
    var keep = [rows[0]];
    for (var i = 1; i < rows.length; i++) {
      if ((String(rows[i][5]) !== 'false' && rows[i][5] !== false) && Number(rows[i][4] || 0) > now) {
        keep.push(rows[i]);
      }
    }
    sh.clearContents();
    sh.getRange(1, 1, keep.length, 6).setValues(keep);
  }
  sh.appendRow([token, user.username, user.role, now, now + SESSION_TTL_MS, true]);
  return token;
}

function revokeUserSessions_(role, username, keepToken) {
  var sh = getOrCreateSheet_('Sessions', ['token', 'username', 'role', 'issuedAt', 'expiresAt', 'active']);
  var rows = sh.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    var rowTok = String(rows[i][0] || '');
    if (keepToken && timingSafeEq_(rowTok, keepToken)) continue; // Keep Admin's own active token on self-update
    var matchRole = role && String(rows[i][2]).toLowerCase() === String(role).toLowerCase();
    var matchUser = username && normUser_(rows[i][1]) === normUser_(username);
    if (matchRole || matchUser) {
      sh.getRange(i + 1, 6).setValue(false);
    }
  }
}

function authenticate_(payload) {
  var token = String((payload && payload.token) || '').trim();
  if (token) {
    var sh = getOrCreateSheet_('Sessions', ['token', 'username', 'role', 'issuedAt', 'expiresAt', 'active']);
    var rows = sh.getDataRange().getValues();
    var now = Date.now();
    for (var i = rows.length - 1; i >= 1; i--) {
      if (timingSafeEq_(rows[i][0], token)) {
        var active = String(rows[i][5]) !== 'false' && rows[i][5] !== false;
        var exp = Number(rows[i][4] || 0);
        if (active && exp > now) {
          return { ok: true, username: String(rows[i][1]), role: String(rows[i][2]), token: token };
        }
        return { ok: false, error: 'Session expired or revoked.' };
      }
    }
  }
  // Optional ADMIN_SECRET / role syncToken check
  var adminSecret = getProps_().getProperty('ADMIN_SECRET') || '';
  var syncTok = String((payload && payload.syncToken) || '').trim();
  if (adminSecret && syncTok && timingSafeEq_(adminSecret, syncTok)) {
    return { ok: true, username: 'admin.secret', role: 'admin', token: '' };
  }
  return { ok: false, error: 'Unauthorized — please log in.' };
}

function invalidateSession_(token) {
  if (!token) return;
  var sh = getOrCreateSheet_('Sessions', ['token', 'username', 'role', 'issuedAt', 'expiresAt', 'active']);
  var rows = sh.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (timingSafeEq_(rows[i][0], token)) {
      sh.getRange(i + 1, 6).setValue(false);
      return;
    }
  }
}

// ---------- Cross-Portal Bridge (Sanitized + ACL) ----------
function readBridgeChannel_(channel) {
  var sh = getOrCreateSheet_('Bridge', ['channel', 'payloadJson', 'updatedAt', 'updatedBy']);
  var rows = sh.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === channel) {
      try { return JSON.parse(String(rows[i][1] || '[]')); } catch (e) { return []; }
    }
  }
  return [];
}

function writeBridgeChannel_(channel, items, actor) {
  var sh = getOrCreateSheet_('Bridge', ['channel', 'payloadJson', 'updatedAt', 'updatedBy']);
  var rows = sh.getDataRange().getValues();
  var now = new Date().toISOString();
  var clean = Array.isArray(items) ? items : [];
  // Strictly strip sensitive fields if ever passed into hr_to_gate
  if (channel === 'hr_to_gate') {
    clean = clean.map(function (r) {
      return {
        empId: String((r && r.empId) || '').toUpperCase(),
        name: String((r && r.name) || ''),
        dept: String((r && r.dept) || ''),
        status: /EXIT|TERM|RESIGN|RELIEV|INACT/i.test(String((r && r.status) || '')) ? 'EXITED' : (String((r && r.status) || 'ACTIVE').toUpperCase() === 'ON_HOLD' ? 'ON_HOLD' : 'ACTIVE'),
        idExpiry: String((r && r.idExpiry) || '').slice(0, 10)
      };
    }).filter(function (x) { return x.empId; });
  }
  var json = JSON.stringify(clean);
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === channel) {
      sh.getRange(i + 1, 2, 1, 3).setValues([[json, now, actor]]);
      return clean.length;
    }
  }
  sh.appendRow([channel, json, now, actor]);
  return clean.length;
}

// ---------- Drive Vault File Upload ----------
function handleUploadVaultFile_(auth, payload) {
  var targetRole = String(payload.role || auth.role).toLowerCase();
  if (auth.role !== 'admin' && targetRole !== auth.role) {
    return { ok: false, error: 'Forbidden — cannot upload into another department Vault.' };
  }
  var bp = BHLS_VAULT_BLUEPRINT[targetRole];
  if (!bp) return { ok: false, error: 'Invalid Vault role.' };
  var folderId = getProps_().getProperty('VAULT_' + targetRole.toUpperCase() + '_ID') || '';
  var rootFolder = folderId ? DriveApp.getFolderById(folderId) : getOrCreateRootFolder_(bp.name);
  var subName = String(payload.subfolderName || bp.subfolders[0] || '');
  if (bp.subfolders.indexOf(subName) === -1) subName = bp.subfolders[0];
  var targetFolder = getOrCreateChildFolder_(rootFolder, subName);

  var dataUrl = String(payload.base64 || '');
  var m = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  var mime = (m ? m[1] : String(payload.mimeType || '')).toLowerCase().trim();
  if (ALLOWED_UPLOAD_MIMES.indexOf(mime) === -1) {
    return { ok: false, error: 'Unsupported file type. Allowed: JPEG, PNG, WebP, PDF.' };
  }
  var b64 = m ? m[2] : dataUrl;
  var bytes = Utilities.base64Decode(b64);
  if (bytes.length > 8 * 1024 * 1024) {
    return { ok: false, error: 'File exceeds 8 MB limit.' };
  }
  var fname = sanitizeName_(payload.refId || 'DOC') + '_' + sanitizeName_(payload.fileName || 'upload.bin');
  var blob = Utilities.newBlob(bytes, mime, fname);
  var file = targetFolder.createFile(blob);
  appendAudit_(auth.username, auth.role, 'VAULT_UPLOAD', targetRole + '/' + subName + '/' + fname);
  return { ok: true, fileId: file.getId(), fileName: file.getName(), viewUrl: file.getUrl() };
}

// ---------- Daily Digest & Weekly Backup ----------
function runDigestInternal() {
  var email = getProps_().getProperty('ADMIN_ALERT_EMAIL') || 'balsonsportals@gmail.com';
  var chain = verifyAuditChain_();
  var users = readUsers_().length;
  var hrCount = readBridgeChannel_('hr_to_gate').length;
  var holds = readBridgeChannel_('store_to_hr').length;
  var body = [
    'BALSONS v2027 Daily Executive Digest',
    'Date: ' + new Date().toISOString().slice(0, 10),
    'Active Seats Configured: ' + users + ' / 4',
    'HR -> Gate Pass Records: ' + hrCount,
    'Store -> HR Exit Holds: ' + holds,
    'Audit Chain Intact: ' + (chain.intact ? 'YES (' + chain.rows + ' rows)' : 'ALERT — broken at seq #' + chain.brokenAtSeq)
  ].join('\n');
  if (email) {
    MailApp.sendEmail(email, '[BALSONS v2027] Daily Security & Operations Digest', body);
  }
  appendAudit_('system', 'admin', 'DAILY_DIGEST', email ? ('Emailed ' + email) : 'Generated (no email)');
  return { ok: true, emailed: !!email, chain: chain };
}

function runBackupInternal() {
  var folderId = getProps_().getProperty('VAULT_ADMIN_ID') || '';
  var adminVault = folderId ? DriveApp.getFolderById(folderId) : getOrCreateRootFolder_(BHLS_VAULT_BLUEPRINT.admin.name);
  var bkFolder = getOrCreateChildFolder_(adminVault, '02_Database_Backups');
  var snap = {
    version: '2027.1.0',
    exportedAt: new Date().toISOString(),
    users: readUsers_().map(publicUser_),
    bridge: {
      hr_to_gate: readBridgeChannel_('hr_to_gate'),
      store_to_gate: readBridgeChannel_('store_to_gate'),
      gate_to_store: readBridgeChannel_('gate_to_store'),
      store_to_hr: readBridgeChannel_('store_to_hr')
    },
    idleMinutes: Number(getPolicyVal_('idleMinutes') || 15)
  };
  var name = 'BALSONS_v2027_Admin_Backup_' + new Date().toISOString().slice(0, 10) + '.json';
  var file = bkFolder.createFile(Utilities.newBlob(JSON.stringify(snap, null, 2), 'application/json', name));
  appendAudit_('system', 'admin', 'WEEKLY_BACKUP', name);
  return { ok: true, fileName: name, fileId: file.getId(), viewUrl: file.getUrl() };
}

// ---------- HTTP Entrypoints ----------
function doGet(e) {
  var p = (e && e.parameter) || {};
  var action = String(p.action || 'health');
  if (action === 'health') {
    return jsonOut_({ ok: true, service: 'BALSONS_v2027_Admin_DB', needsSetup: needsSetup_() });
  }
  var auth = authenticate_(p);
  if (!auth.ok) return jsonOut_(auth);

  if (action === 'verifyAuditChain') {
    if (auth.role !== 'admin') return jsonOut_({ ok: false, error: 'Admin only.' });
    return jsonOut_(verifyAuditChain_());
  }
  if (action === 'listUsers') {
    if (auth.role !== 'admin') return jsonOut_({ ok: false, error: 'Admin only.' });
    return jsonOut_({ ok: true, users: readUsers_().map(publicUser_) });
  }
  if (action === 'pullBridge') {
    var allowed = BHLS_BRIDGE_ACL[auth.role] || [];
    var out = {};
    allowed.forEach(function (ch) { out[ch] = readBridgeChannel_(ch); });
    return jsonOut_({ ok: true, role: auth.role, bridge: out });
  }
  if (action === 'getPolicy') {
    var vaultsRaw = getPolicyVal_('vaultsJson');
    var vaults = {};
    try { vaults = vaultsRaw ? JSON.parse(vaultsRaw) : {}; } catch (err) {}
    var epsRaw = getPolicyVal_('deptEndpointsJson');
    var endpoints = {};
    try { endpoints = epsRaw ? JSON.parse(epsRaw) : {}; } catch (err2) {}
    return jsonOut_({
      ok: true,
      idleMinutes: Number(getPolicyVal_('idleMinutes') || 15),
      vaults: vaults,
      endpoints: endpoints
    });
  }
  return jsonOut_({ ok: false, error: 'Unknown GET action: ' + action });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var payload = JSON.parse(raw);
    var action = String(payload.action || '');

    if (action === 'setupInitialAdmin') {
      if (!needsSetup_()) return jsonOut_({ ok: false, error: 'Admin seat already initialized.' });
      var u0 = normUser_(payload.username);
      var p0 = String(payload.pin6 || '');
      if (!USERNAME_REGEX.test(u0)) return jsonOut_({ ok: false, error: 'Invalid username (3-32 chars).' });
      if (!PIN_REGEX_6.test(p0)) return jsonOut_({ ok: false, error: 'PIN must be strictly 6 digits.' });
      var salt0 = randomHex_();
      var hash0 = hashPin6_(p0, salt0);
      var shU = getOrCreateSheet_('Users', ['username', 'displayName', 'role', 'pinHash', 'pinSalt', 'active', 'mustChangePin', 'updatedAt', 'updatedBy']);
      shU.appendRow([u0, String(payload.displayName || 'Admin'), 'admin', hash0, salt0, true, false, new Date().toISOString(), u0]);
      appendAudit_(u0, 'admin', 'FIRST_RUN_SETUP', 'Admin seat initialized');
      return jsonOut_({ ok: true, user: { username: u0, role: 'admin', active: true } });
    }

    if (action === 'login') {
      var uname = normUser_(payload.username);
      var pin = String(payload.pin6 || payload.pin || '');
      if (!USERNAME_REGEX.test(uname) || !PIN_REGEX_6.test(pin)) {
        return jsonOut_({ ok: false, error: 'Enter a valid username and 6-digit PIN.' });
      }
      var lk = getLockout_(uname);
      var now = Date.now();
      if (lk.untilMs > now) {
        var rem = Math.ceil((lk.untilMs - now) / 1000);
        return jsonOut_({ ok: false, locked: true, retrySec: rem, error: 'Account locked. Retry in ' + rem + 's.' });
      }
      var users = readUsers_();
      var match = null;
      for (var i = 0; i < users.length; i++) {
        if (users[i].username === uname) { match = users[i]; break; }
      }
      if (!match || !match.active || !timingSafeEq_(hashPin6_(pin, match.pinSalt), match.pinHash)) {
        var fails = lk.fails + 1;
        var until = 0;
        var locked = false;
        if (fails >= MAX_LOGIN_ATTEMPTS) { fails = 0; until = now + LOCKOUT_MS; locked = true; }
        setLockout_(uname, fails, until);
        appendAudit_(uname, 'unknown', locked ? 'AUTH_LOCKOUT' : 'LOGIN_FAIL', locked ? 'Locked 30s' : ('Fail ' + fails + '/' + MAX_LOGIN_ATTEMPTS));
        return jsonOut_({ ok: false, locked: locked, error: locked ? 'Too many failed attempts — locked 30s.' : 'Invalid username or 6-digit PIN.' });
      }
      setLockout_(uname, 0, 0);
      var tkn = createSession_(match);
      var idle = Math.max(2, Math.min(120, Number(getPolicyVal_('idleMinutes') || 15)));
      appendAudit_(match.username, match.role, 'LOGIN_OK', 'Server verified login');
      return jsonOut_({
        ok: true,
        serverToken: tkn,
        user: publicUser_(match),
        idleMinutes: idle
      });
    }

    var auth = authenticate_(payload);
    if (!auth.ok) return jsonOut_(auth);

    if (action === 'logout') {
      invalidateSession_(auth.token);
      appendAudit_(auth.username, auth.role, 'LOGOUT', 'Session revoked');
      return jsonOut_({ ok: true });
    }

    if (action === 'upsertUser' || action === 'resetUserPin' || action === 'setUserActive') {
      if (auth.role !== 'admin') return jsonOut_({ ok: false, error: 'Admin only.' });
      var targetRole = String(payload.role || '').toLowerCase();
      if (BHLS_ROLES.indexOf(targetRole) === -1) return jsonOut_({ ok: false, error: 'Invalid role.' });
      var all = readUsers_();
      var existing = null;
      for (var k = 0; k < all.length; k++) {
        if (all[k].role === targetRole) { existing = all[k]; break; }
      }
      var targetUser = payload.username ? normUser_(payload.username) : (existing ? existing.username : '');
      if (!USERNAME_REGEX.test(targetUser)) return jsonOut_({ ok: false, error: 'Invalid username.' });
      for (var j = 0; j < all.length; j++) {
        if (all[j].username === targetUser && all[j].role !== targetRole) {
          return jsonOut_({ ok: false, error: 'Username already assigned to ' + all[j].role.toUpperCase() });
        }
      }
      var pinSalt = existing ? existing.pinSalt : '';
      var pinHash = existing ? existing.pinHash : '';
      var pinChanged = false;
      if (payload.pin6 !== undefined && String(payload.pin6) !== '') {
        if (!PIN_REGEX_6.test(String(payload.pin6))) return jsonOut_({ ok: false, error: 'PIN must be strictly 6 digits.' });
        pinSalt = randomHex_();
        pinHash = hashPin6_(String(payload.pin6), pinSalt);
        pinChanged = true;
      } else if (!existing) {
        return jsonOut_({ ok: false, error: '6-digit PIN required for new department seat.' });
      }
      var active = (payload.active !== undefined) ? !!payload.active : (existing ? existing.active : true);
      if (targetRole === 'admin' && !active) return jsonOut_({ ok: false, error: 'Cannot disable Admin seat.' });
      var row = [targetUser, String(payload.displayName || (existing && existing.displayName) || targetRole.toUpperCase()), targetRole, pinHash, pinSalt, active, !!payload.mustChangePin, new Date().toISOString(), auth.username];
      var shUsers = getOrCreateSheet_('Users', ['username', 'displayName', 'role', 'pinHash', 'pinSalt', 'active', 'mustChangePin', 'updatedAt', 'updatedBy']);
      if (existing) shUsers.getRange(existing.rowIdx, 1, 1, 9).setValues([row]);
      else shUsers.appendRow(row);
      // Immediately revoke active sessions if seat is disabled, PIN reset, or renamed
      // Preserve Admin's own caller token on self-update so Admin isn't locked out mid-session
      if (existing && (!active || pinChanged || existing.username !== targetUser)) {
        var keepTok = (targetRole === 'admin' && active && auth.token) ? auth.token : '';
        revokeUserSessions_(targetRole, existing.username, keepTok);
        // Update active caller username if Admin renamed self
        if (keepTok) {
          var sSh = getOrCreateSheet_('Sessions', ['token', 'username', 'role', 'issuedAt', 'expiresAt', 'active']);
          var sRows = sSh.getDataRange().getValues();
          for (var si = 1; si < sRows.length; si++) {
            if (timingSafeEq_(String(sRows[si][0] || ''), keepTok)) {
              sSh.getRange(si + 1, 2).setValue(targetUser);
              break;
            }
          }
        }
      }
      appendAudit_(auth.username, auth.role, existing ? 'USER_UPDATED' : 'USER_CREATED', targetRole.toUpperCase() + ' -> ' + targetUser + (pinChanged ? ' (PIN reset)' : '') + (!active ? ' (disabled)' : ''));
      return jsonOut_({ ok: true, user: { username: targetUser, role: targetRole, active: active } });
    }

    if (action === 'savePolicy') {
      if (auth.role !== 'admin') return jsonOut_({ ok: false, error: 'Admin only.' });
      if (payload.idleMinutes !== undefined) {
        var clamped = Math.max(2, Math.min(120, Number(payload.idleMinutes) || 15));
        setPolicyVal_('idleMinutes', String(clamped));
      }
      if (payload.endpoints && typeof payload.endpoints === 'object') {
        var cleanEps = {};
        ['hr', 'gate', 'store'].forEach(function (rk) {
          var u = String(payload.endpoints[rk] || '').trim();
          if (!u || /^https:\/\/[^\s]+$/i.test(u)) cleanEps[rk] = u;
        });
        setPolicyVal_('deptEndpointsJson', JSON.stringify(cleanEps));
      }
      appendAudit_(auth.username, auth.role, 'POLICY_UPDATED', 'idleMinutes=' + getPolicyVal_('idleMinutes'));
      return jsonOut_({ ok: true, idleMinutes: Number(getPolicyVal_('idleMinutes') || 15) });
    }

    if (action === 'pushBridge') {
      var ch = String(payload.channel || '');
      var acl = BHLS_BRIDGE_ACL[auth.role] || [];
      if (acl.indexOf(ch) === -1) return jsonOut_({ ok: false, error: 'Bridge channel forbidden for role: ' + auth.role });
      var items = Array.isArray(payload.items) ? payload.items : [];
      var finalItems = payload.replace ? items : readBridgeChannel_(ch).concat(items);
      var cnt = writeBridgeChannel_(ch, finalItems, auth.username);
      appendAudit_(auth.username, auth.role, 'BRIDGE_PUSH', ch + ' (' + cnt + ' items)');
      return jsonOut_({ ok: true, channel: ch, count: cnt });
    }

    if (action === 'uploadVaultFile') {
      return jsonOut_(handleUploadVaultFile_(auth, payload));
    }

    if (action === 'runDigest') {
      if (auth.role !== 'admin') return jsonOut_({ ok: false, error: 'Admin only.' });
      return jsonOut_(runDigestInternal());
    }

    if (action === 'runBackup') {
      if (auth.role !== 'admin') return jsonOut_({ ok: false, error: 'Admin only.' });
      return jsonOut_(runBackupInternal());
    }

    if (action === 'setupFreshEnvironment') {
      if (auth.role !== 'admin') return jsonOut_({ ok: false, error: 'Admin only.' });
      return jsonOut_(setupFreshEnvironment());
    }

    return jsonOut_({ ok: false, error: 'Unknown POST action: ' + action });
  } catch (err) {
    return jsonOut_({ ok: false, error: String((err && err.message) || err) });
  } finally {
    lock.releaseLock();
  }
}
