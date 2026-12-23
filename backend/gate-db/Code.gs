/**
 * BALSONS Enterprise Command Portal v2027 — Main Gate DB & Vault (Code.gs)
 * Google Account: balsonsportals@gmail.com
 *
 * Script Properties: SYNC_TOKEN, ADMIN_SECRET (optional), GATE_VAULT_FOLDER_ID (optional)
 */

var GATE_SUBFOLDERS = [
  '01_Returnable_Challans_v4',
  '02_Material_Inward_Logs',
  '03_Material_Outward_Logs',
  '04_EWay_Bills_and_Photos',
  '05_Daily_Gate_Reports'
];
var GATE_ALLOWED_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
var GATE_HEADERS = {
  Inward: ['ref', 'date', 'cat', 'json', 'updatedAt'],
  Outward: ['ref', 'date', 'eway', 'json', 'updatedAt'],
  Vehicles: ['uid', 'vehNo', 'inTime', 'json', 'updatedAt'],
  Visitors: ['passNo', 'name', 'inTime', 'json', 'updatedAt'],
  Contractors: ['id', 'name', 'status', 'json', 'updatedAt'],
  Challans: ['challanNo', 'type', 'status', 'dueDate', 'json', 'updatedAt'],
  Audit_Log: ['timestamp', 'actor', 'action', 'detail']
};

function gtJson_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function gtSheet_(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (headers && headers.length) { sh.getRange(1, 1, 1, headers.length).setValues([headers]); sh.setFrozenRows(1); }
  }
  return sh;
}

function setupGateDatabase() {
  gtSheet_('Inward', ['ref', 'date', 'cat', 'json', 'updatedAt']);
  gtSheet_('Outward', ['ref', 'date', 'eway', 'json', 'updatedAt']);
  gtSheet_('Vehicles', ['uid', 'vehNo', 'inTime', 'json', 'updatedAt']);
  gtSheet_('Visitors', ['passNo', 'name', 'inTime', 'json', 'updatedAt']);
  gtSheet_('Contractors', ['id', 'name', 'status', 'json', 'updatedAt']);
  gtSheet_('Challans', ['challanNo', 'type', 'status', 'dueDate', 'json', 'updatedAt']);
  gtSheet_('Audit_Log', ['timestamp', 'actor', 'action', 'detail']);
  return { ok: true, message: 'Gate DB tabs initialized.' };
}

function gtTimingEq_(a, b) {
  var sa = String(a || ''), sb = String(b || '');
  if (!sa || sa.length !== sb.length) return false;
  var d = 0;
  for (var i = 0; i < sa.length; i++) d |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return d === 0;
}

function gtAuthorized_(payload) {
  var props = PropertiesService.getScriptProperties();
  var tok = String((payload && (payload.syncToken || payload.token)) || '').trim();
  var expected = props.getProperty('SYNC_TOKEN') || '';
  var adminSecret = props.getProperty('ADMIN_SECRET') || '';
  if (expected && gtTimingEq_(tok, expected)) return true;
  if (adminSecret && gtTimingEq_(tok, adminSecret)) return true;
  return false;
}

function gtReadJsonCol_(name, colIdx) {
  var sh = gtSheet_(name, GATE_HEADERS[name] || ['json']);
  var rows = sh.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    try { out.push(JSON.parse(String(rows[i][colIdx] || '{}'))); } catch (e) {}
  }
  return out;
}

function gtVaultFolder_(subName) {
  var id = PropertiesService.getScriptProperties().getProperty('GATE_VAULT_FOLDER_ID') || '';
  var root = id ? DriveApp.getFolderById(id) : (function () {
    var it = DriveApp.getFoldersByName('BALSONS_v2027_Gate_Vault');
    return it.hasNext() ? it.next() : DriveApp.createFolder('BALSONS_v2027_Gate_Vault');
  })();
  var safeSub = GATE_SUBFOLDERS.indexOf(subName) !== -1 ? subName : GATE_SUBFOLDERS[0];
  var it = root.getFoldersByName(safeSub);
  return it.hasNext() ? it.next() : root.createFolder(safeSub);
}

function gtSafeName_(s) { return String(s || 'FILE').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80); }

function gtSafeCell_(v) {
  var s = String(v == null ? '' : v);
  return (s && /^\s*[=+\-@\t\r]/.test(s)) ? ("'" + s) : s;
}

function gtAudit_(actor, action, detail) {
  gtSheet_('Audit_Log', GATE_HEADERS.Audit_Log).appendRow([
    "'" + new Date().toISOString(), gtSafeCell_(actor), gtSafeCell_(action), gtSafeCell_(String(detail || '').slice(0, 300))
  ]);
}

function getOverdueSummary_() {
  var today = new Date().toISOString().slice(0, 10);
  var challans = gtReadJsonCol_('Challans', 4);
  var inward = gtReadJsonCol_('Inward', 3);
  var overdue = challans.filter(function (c) {
    return c && c.type !== 'Non-Returnable' && c.status !== 'CLOSED' && c.dueDate && String(c.dueDate).slice(0, 10) < today;
  });
  var tpiDue = inward.filter(function (m) {
    if (!m || !m.tpiDue) return false;
    var diff = (new Date(String(m.tpiDue).slice(0, 10) + 'T00:00:00Z') - new Date(today + 'T00:00:00Z')) / 86400000;
    return diff <= 30;
  });
  return { ok: true, today: today, overdueChallans: overdue, inwardTpiAlerts: tpiDue };
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  var action = String(p.action || 'health');
  if (action === 'health') return gtJson_({ ok: true, service: 'BALSONS_v2027_Gate_DB' });
  if (!gtAuthorized_(p)) return gtJson_({ ok: false, error: 'Unauthorized.' });

  if (action === 'getAll') {
    return gtJson_({
      ok: true,
      inward: gtReadJsonCol_('Inward', 3),
      outward: gtReadJsonCol_('Outward', 3),
      vehicles: gtReadJsonCol_('Vehicles', 3),
      visitors: gtReadJsonCol_('Visitors', 3),
      contractors: gtReadJsonCol_('Contractors', 3),
      challans: gtReadJsonCol_('Challans', 4)
    });
  }
  if (action === 'getOverdueSummary') return gtJson_(getOverdueSummary_());
  return gtJson_({ ok: false, error: 'Unknown GET action: ' + action });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!gtAuthorized_(payload)) return gtJson_({ ok: false, error: 'Unauthorized.' });
    var action = String(payload.action || '');

    if (action === 'uploadGatePhoto') {
      var dataUrl = String(payload.base64 || '');
      var m = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (!m) return gtJson_({ ok: false, error: 'Invalid base64 data URL.' });
      var mime = m[1].toLowerCase().trim();
      if (GATE_ALLOWED_MIMES.indexOf(mime) === -1) return gtJson_({ ok: false, error: 'Unsupported file type. Allowed: JPEG, PNG, WebP, PDF.' });
      var bytes = Utilities.base64Decode(m[2]);
      if (bytes.length > 6 * 1024 * 1024) return gtJson_({ ok: false, error: 'File exceeds 6 MB limit.' });
      var folder = gtVaultFolder_(String(payload.subfolderName || '04_EWay_Bills_and_Photos'));
      var fname = gtSafeName_(payload.ref || 'GATE') + '_' + gtSafeName_(payload.fileName || 'photo.jpg');
      var file = folder.createFile(Utilities.newBlob(bytes, mime, fname));
      gtAudit_(payload.actorUsername || 'gate', 'UPLOAD_PHOTO', fname);
      return gtJson_({ ok: true, fileId: file.getId(), fileName: file.getName(), viewUrl: file.getUrl() });
    }

    if (action === 'syncAll') {
      var d = payload.data || payload;
      var now = new Date().toISOString();
      var updatedTabs = [];

      var write = function (tab, list, mapper) {
        if (!Array.isArray(list)) return; // Prevent partial-payload wipe!
        var headers = GATE_HEADERS[tab];
        var sh = gtSheet_(tab, headers);
        sh.clearContents();
        sh.getRange(1, 1, 1, headers.length).setValues([headers]);
        if (list.length) sh.getRange(2, 1, list.length, headers.length).setValues(list.map(mapper));
        updatedTabs.push(tab + ':' + list.length);
      };

      write('Inward', d.inward, function (x) { return [gtSafeCell_(x.ref), gtSafeCell_(x.date), gtSafeCell_(x.cat), JSON.stringify(x), "'" + now]; });
      write('Outward', d.outward, function (x) { return [gtSafeCell_(x.ref), gtSafeCell_(x.date), gtSafeCell_(x.eway), JSON.stringify(x), "'" + now]; });
      write('Vehicles', d.vehicles, function (x) { return [gtSafeCell_(x.uid), gtSafeCell_(x.vehNo), gtSafeCell_(x.inTime), JSON.stringify(x), "'" + now]; });
      write('Visitors', d.visitors, function (x) { return [gtSafeCell_(x.passNo), gtSafeCell_(x.name), gtSafeCell_(x.inTime), JSON.stringify(x), "'" + now]; });
      write('Contractors', d.contractors, function (x) { return [gtSafeCell_(x.id), gtSafeCell_(x.name), gtSafeCell_(x.status || 'Active'), JSON.stringify(x), "'" + now]; });
      write('Challans', d.challans, function (x) { return [gtSafeCell_(x.challanNo), gtSafeCell_(x.type || 'Returnable'), gtSafeCell_(x.status || 'OPEN'), gtSafeCell_(x.dueDate), JSON.stringify(x), "'" + now]; });

      gtAudit_(payload.actorUsername || 'gate', 'SYNC_ALL', updatedTabs.join(', ') || 'no-op');
      return gtJson_({ ok: true, syncedAt: now, updatedTabs: updatedTabs });
    }

    return gtJson_({ ok: false, error: 'Unknown POST action: ' + action });
  } catch (err) {
    return gtJson_({ ok: false, error: String((err && err.message) || err) });
  } finally {
    lock.releaseLock();
  }
}
