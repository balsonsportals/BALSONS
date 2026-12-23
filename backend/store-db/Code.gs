/**
 * BALSONS Enterprise Command Portal v2027 — Store DB & Vault (Code.gs)
 * Google Account: balsonsportals@gmail.com
 * Exact 4 Tabs: Tools, Custody_Loans, HSE_Gaps, History_Log (+ Audit_Log)
 * Supports timestamp-based merge sync (newer updatedAt wins).
 *
 * Script Properties: SYNC_TOKEN, ADMIN_SECRET (optional), STORE_VAULT_FOLDER_ID (optional),
 *                    ADMIN_ALERT_EMAIL (defaults to balsonsportals@gmail.com)
 */

var STORE_SUBFOLDERS = [
  '01_TPI_Certificates',
  '02_Calibration_Reports',
  '03_Issue_and_Return_Slips',
  '04_Tool_QR_Label_Sheets',
  '05_Store_Stock_Audits'
];
var STORE_ALLOWED_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
var STORE_HEADERS = {
  Tools: ['toolCode', 'category', 'name', 'updatedAt', 'json'],
  Custody_Loans: ['loanId', 'toolCode', 'empId', 'status', 'updatedAt', 'json'],
  HSE_Gaps: ['gapId', 'priority', 'item', 'updatedAt', 'json'],
  History_Log: ['logId', 'timestamp', 'actor', 'action', 'ref', 'detail'],
  Audit_Log: ['timestamp', 'actor', 'action', 'detail']
};

function stJson_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function stSheet_(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (headers && headers.length) { sh.getRange(1, 1, 1, headers.length).setValues([headers]); sh.setFrozenRows(1); }
  }
  return sh;
}

function setupStoreDatabase() {
  stSheet_('Tools', ['toolCode', 'category', 'name', 'updatedAt', 'json']);
  stSheet_('Custody_Loans', ['loanId', 'toolCode', 'empId', 'status', 'updatedAt', 'json']);
  stSheet_('HSE_Gaps', ['gapId', 'priority', 'item', 'updatedAt', 'json']);
  stSheet_('History_Log', ['logId', 'timestamp', 'actor', 'action', 'ref', 'detail']);
  stSheet_('Audit_Log', ['timestamp', 'actor', 'action', 'detail']);
  return { ok: true, message: 'Store DB 4 tabs initialized.' };
}

function stTimingEq_(a, b) {
  var sa = String(a || ''), sb = String(b || '');
  if (!sa || sa.length !== sb.length) return false;
  var d = 0;
  for (var i = 0; i < sa.length; i++) d |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return d === 0;
}

function stAuthorized_(payload) {
  var props = PropertiesService.getScriptProperties();
  var tok = String((payload && (payload.syncToken || payload.token)) || '').trim();
  var expected = props.getProperty('SYNC_TOKEN') || '';
  var adminSecret = props.getProperty('ADMIN_SECRET') || '';
  if (expected && stTimingEq_(tok, expected)) return true;
  if (adminSecret && stTimingEq_(tok, adminSecret)) return true;
  return false;
}

function parseTs_(v) {
  var t = v ? new Date(v).getTime() : 0;
  return isNaN(t) ? 0 : t;
}

function stSafeCell_(v) {
  var s = String(v == null ? '' : v);
  return (s && /^\s*[=+\-@\t\r]/.test(s)) ? ("'" + s) : s;
}

function mergeByKey_(sheetItems, incomingItems, keyFn) {
  var getKey = (typeof keyFn === 'function') ? keyFn : function (it) { return it && it[keyFn]; };
  var map = {};
  (sheetItems || []).forEach(function (it) {
    var k = getKey(it);
    if (k) map[String(k)] = it;
  });
  (incomingItems || []).forEach(function (it) {
    var k = getKey(it);
    if (!k) return;
    k = String(k);
    var prev = map[k];
    if (!prev || parseTs_(it.updatedAt) >= parseTs_(prev.updatedAt)) {
      map[k] = it;
    }
  });
  return Object.keys(map).sort().map(function (k) { return map[k]; });
}

function mergeLogs_(sheetLogs, incomingLogs) {
  var seen = {};
  var all = [];
  (sheetLogs || []).concat(incomingLogs || []).forEach(function (l) {
    if (!l) return;
    var id = String(l.logId || (l.timestamp + '|' + l.action + '|' + l.ref));
    if (seen[id]) return;
    seen[id] = true;
    all.push(l);
  });
  all.sort(function (a, b) { return parseTs_(b.timestamp) - parseTs_(a.timestamp); });
  return all.slice(0, 1000);
}

function stReadJsonCol_(name, colIdx) {
  var sh = stSheet_(name, STORE_HEADERS[name] || ['json']);
  var rows = sh.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    try { out.push(JSON.parse(String(rows[i][colIdx] || '{}'))); } catch (e) {}
  }
  return out;
}

function stReadLogs_() {
  var rows = stSheet_('History_Log', ['logId', 'timestamp', 'actor', 'action', 'ref', 'detail']).getDataRange().getValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    if (!rows[i][0] && !rows[i][1]) continue;
    out.push({
      logId: String(rows[i][0] || ''),
      timestamp: String(rows[i][1] || ''),
      actor: String(rows[i][2] || ''),
      action: String(rows[i][3] || ''),
      ref: String(rows[i][4] || ''),
      detail: String(rows[i][5] || '')
    });
  }
  return out;
}

function stWriteAll_(tools, loans, hseGaps, historyLog) {
  var writeJson = function (tab, headers, list, mapper) {
    var sh = stSheet_(tab, headers);
    sh.clearContents();
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    if (list.length) sh.getRange(2, 1, list.length, headers.length).setValues(list.map(mapper));
  };
  writeJson('Tools', ['toolCode', 'category', 'name', 'updatedAt', 'json'], tools, function (t) {
    return [stSafeCell_(t.toolCode), stSafeCell_(t.category), stSafeCell_(t.name), "'" + (t.updatedAt || ''), JSON.stringify(t)];
  });
  writeJson('Custody_Loans', ['loanId', 'toolCode', 'empId', 'status', 'updatedAt', 'json'], loans, function (l) {
    return [stSafeCell_(l.loanId), stSafeCell_(l.toolCode), stSafeCell_(l.empId), stSafeCell_(l.status || 'ISSUED'), "'" + (l.updatedAt || ''), JSON.stringify(l)];
  });
  writeJson('HSE_Gaps', ['gapId', 'priority', 'item', 'updatedAt', 'json'], hseGaps, function (g) {
    return [stSafeCell_(g.gapId || g.item), stSafeCell_(g.priority), stSafeCell_(g.item), "'" + (g.updatedAt || ''), JSON.stringify(g)];
  });
  var lSh = stSheet_('History_Log', ['logId', 'timestamp', 'actor', 'action', 'ref', 'detail']);
  lSh.clearContents();
  lSh.getRange(1, 1, 1, 6).setValues([['logId', 'timestamp', 'actor', 'action', 'ref', 'detail']]);
  if (historyLog.length) {
    lSh.getRange(2, 1, historyLog.length, 6).setValues(historyLog.map(function (l) {
      return [stSafeCell_(l.logId), "'" + (l.timestamp || ''), stSafeCell_(l.actor), stSafeCell_(l.action), stSafeCell_(l.ref), stSafeCell_(l.detail)];
    }));
  }
}

function stVaultFolder_(subName) {
  var id = PropertiesService.getScriptProperties().getProperty('STORE_VAULT_FOLDER_ID') || '';
  var root = id ? DriveApp.getFolderById(id) : (function () {
    var it = DriveApp.getFoldersByName('BALSONS_v2027_Store_Vault');
    return it.hasNext() ? it.next() : DriveApp.createFolder('BALSONS_v2027_Store_Vault');
  })();
  var safeSub = STORE_SUBFOLDERS.indexOf(subName) !== -1 ? subName : STORE_SUBFOLDERS[0];
  var it = root.getFoldersByName(safeSub);
  return it.hasNext() ? it.next() : root.createFolder(safeSub);
}

function stSafeName_(s) { return String(s || 'FILE').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80); }

function sendDailyStoreAlerts() {
  var today = new Date().toISOString().slice(0, 10);
  var todayMs = new Date(today + 'T00:00:00Z').getTime();
  var tools = stReadJsonCol_('Tools', 4);
  var tpiAlerts = [];
  var lowStock = [];

  tools.forEach(function (t) {
    // Check BOTH tpiExpiry and calExpiry independently so an expired calibration is never masked
    [['TPI', t.tpiExpiry], ['Cal', t.calExpiry]].forEach(function (pair) {
      var exp = pair[1];
      if (!exp) return;
      var days = Math.round((new Date(String(exp).slice(0, 10) + 'T00:00:00Z').getTime() - todayMs) / 86400000);
      if (days <= 30) tpiAlerts.push(t.toolCode + ' ' + t.name + ' ' + pair[0] + ' (' + (days < 0 ? 'EXPIRED ' + Math.abs(days) + 'd' : days + 'd left') + ')');
    });
    if (t.minPar !== null && t.minPar !== undefined && t.qty !== null && t.qty !== undefined) {
      var avail = Math.max(0, Number(t.qty) - Number(t.issuedQty || 0));
      if (avail <= Number(t.minPar)) lowStock.push(t.toolCode + ' ' + t.name + ' (avail=' + avail + ', min=' + t.minPar + ')');
    }
  });

  var email = PropertiesService.getScriptProperties().getProperty('ADMIN_ALERT_EMAIL') || 'balsonsportals@gmail.com';
  if ((tpiAlerts.length || lowStock.length) && email) {
    var body = [
      'BALSONS v2027 Store Compliance & Reorder Alert (' + today + ')',
      '',
      'TPI / Calibration Alerts (' + tpiAlerts.length + '):',
      tpiAlerts.length ? tpiAlerts.join('\n') : 'None',
      '',
      'Low-Stock Reorder Alerts (' + lowStock.length + '):',
      lowStock.length ? lowStock.join('\n') : 'None'
    ].join('\n');
    MailApp.sendEmail(email, '[BALSONS v2027 Store] TPI & Reorder Alerts', body);
  }
  return { ok: true, tpiAlerts: tpiAlerts.length, lowStock: lowStock.length };
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  var action = String(p.action || 'health');
  if (action === 'health') return stJson_({ ok: true, service: 'BALSONS_v2027_Store_DB' });
  if (!stAuthorized_(p)) return stJson_({ ok: false, error: 'Unauthorized.' });

  if (action === 'getAll') {
    return stJson_({
      ok: true,
      tools: stReadJsonCol_('Tools', 4),
      loans: stReadJsonCol_('Custody_Loans', 5),
      hseGaps: stReadJsonCol_('HSE_Gaps', 4),
      historyLog: stReadLogs_()
    });
  }
  return stJson_({ ok: false, error: 'Unknown GET action: ' + action });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!stAuthorized_(payload)) return stJson_({ ok: false, error: 'Unauthorized.' });
    var action = String(payload.action || '');

    if (action === 'uploadStoreDoc') {
      var dataUrl = String(payload.base64 || '');
      var m = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (!m) return stJson_({ ok: false, error: 'Invalid base64 data URL.' });
      var mime = m[1].toLowerCase().trim();
      if (STORE_ALLOWED_MIMES.indexOf(mime) === -1) return stJson_({ ok: false, error: 'Unsupported file type. Allowed: JPEG, PNG, WebP, PDF.' });
      var bytes = Utilities.base64Decode(m[2]);
      if (bytes.length > 6 * 1024 * 1024) return stJson_({ ok: false, error: 'File exceeds 6 MB limit.' });
      var folder = stVaultFolder_(String(payload.subfolderName || '01_TPI_Certificates'));
      var fname = stSafeName_(payload.toolCode || 'STORE') + '_' + stSafeName_(payload.fileName || 'doc.pdf');
      var file = folder.createFile(Utilities.newBlob(bytes, mime, fname));
      return stJson_({ ok: true, fileId: file.getId(), fileName: file.getName(), viewUrl: file.getUrl() });
    }

    if (action === 'push' || action === 'syncMerge') {
      var d = payload.data || payload;
      var curTools = stReadJsonCol_('Tools', 4);
      var curLoans = stReadJsonCol_('Custody_Loans', 5);
      var curGaps = stReadJsonCol_('HSE_Gaps', 4);
      var curLogs = stReadLogs_();

      var mergedTools = mergeByKey_(curTools, Array.isArray(d.tools) ? d.tools : [], 'toolCode');
      var mergedLoans = mergeByKey_(curLoans, Array.isArray(d.loans) ? d.loans : [], 'loanId');
      var mergedGaps = mergeByKey_(curGaps, Array.isArray(d.hseGaps) ? d.hseGaps : [], function (g) { return g && (g.gapId || g.item); });
      var mergedLogs = mergeLogs_(curLogs, Array.isArray(d.historyLog) ? d.historyLog : []);

      stWriteAll_(mergedTools, mergedLoans, mergedGaps, mergedLogs);
      return stJson_({
        ok: true,
        syncedAt: new Date().toISOString(),
        tools: mergedTools,
        loans: mergedLoans,
        hseGaps: mergedGaps,
        historyLog: mergedLogs
      });
    }

    if (action === 'runAlerts') {
      return stJson_(sendDailyStoreAlerts());
    }

    return stJson_({ ok: false, error: 'Unknown POST action: ' + action });
  } catch (err) {
    return stJson_({ ok: false, error: String((err && err.message) || err) });
  } finally {
    lock.releaseLock();
  }
}
