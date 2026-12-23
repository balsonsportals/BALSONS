/**
 * BALSONS Enterprise Command Portal v2027 — HR Database & Employee Vault (Code.gs)
 * Google Account: balsonsportals@gmail.com
 *
 * Key Guarantees:
 *   - Persists Employees, Registrations, Attendance, Leaves & Payroll_Locks (lockedMonths!)
 *   - Public submit_registration (hr-register.html) -> Registrations tab + 04_Pending_Registrations
 *   - Public minimal verifyEmployee (hr-verify.html) -> ZERO salary, bank, Aadhaar, PAN, phone
 *   - Authenticated upload_employee_docs -> 6 doc slots into Monthly / Daily / Contract subfolder
 *
 * Script Properties: SYNC_TOKEN (required for syncAll/getAll/upload_employee_docs),
 *                    ADMIN_SECRET (optional override), HR_VAULT_FOLDER_ID (optional, from setupFreshEnvironment)
 */

var HR_CAT_FOLDERS = {
  'Monthly Basis': '01_Monthly_Basis_Employees',
  'Daily Wages Basis': '02_Daily_Wages_Employees',
  'Contract Employee': '03_Contract_Employees'
};
var HR_DOC_SLOTS = ['aadhaar', 'pan', 'bank', 'cert', 'police', 'medical'];
var HR_ALLOWED_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
var HR_HEADERS = {
  Employees: ['empId', 'category', 'name', 'status', 'json', 'updatedAt'],
  Registrations: ['regId', 'name', 'phone', 'status', 'json', 'createdAt'],
  Attendance: ['dateEmpKey', 'json', 'updatedAt'],
  Leaves: ['leaveId', 'empId', 'status', 'json', 'updatedAt'],
  Payroll_Locks: ['monthKey', 'locked', 'lockedBy', 'updatedAt'],
  Audit_Log: ['timestamp', 'actor', 'action', 'detail']
};

function hrJson_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function hrSheet_(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (headers && headers.length) { sh.getRange(1, 1, 1, headers.length).setValues([headers]); sh.setFrozenRows(1); }
  }
  return sh;
}

function setupHrDatabase() {
  hrSheet_('Employees', ['empId', 'category', 'name', 'status', 'json', 'updatedAt']);
  hrSheet_('Registrations', ['regId', 'name', 'phone', 'status', 'json', 'createdAt']);
  hrSheet_('Attendance', ['dateEmpKey', 'json', 'updatedAt']);
  hrSheet_('Leaves', ['leaveId', 'empId', 'status', 'json', 'updatedAt']);
  hrSheet_('Payroll_Locks', ['monthKey', 'locked', 'lockedBy', 'updatedAt']);
  hrSheet_('Audit_Log', ['timestamp', 'actor', 'action', 'detail']);
  return { ok: true, message: 'HR DB tabs initialized (including Payroll_Locks).' };
}

function hrTimingEq_(a, b) {
  var sa = String(a || ''), sb = String(b || '');
  if (!sa || sa.length !== sb.length) return false;
  var d = 0;
  for (var i = 0; i < sa.length; i++) d |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return d === 0;
}

function hrAuthorized_(payload) {
  var props = PropertiesService.getScriptProperties();
  var tok = String((payload && (payload.syncToken || payload.token)) || '').trim();
  var expected = props.getProperty('SYNC_TOKEN') || '';
  var adminSecret = props.getProperty('ADMIN_SECRET') || '';
  if (expected && hrTimingEq_(tok, expected)) return true;
  if (adminSecret && hrTimingEq_(tok, adminSecret)) return true;
  return false;
}

function hrSafeName_(s) { return String(s || 'ITEM').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 70); }

function hrGetVaultRoot_() {
  var id = PropertiesService.getScriptProperties().getProperty('HR_VAULT_FOLDER_ID') || '';
  if (id) return DriveApp.getFolderById(id);
  var it = DriveApp.getFoldersByName('BALSONS_v2027_HR_Vault');
  return it.hasNext() ? it.next() : DriveApp.createFolder('BALSONS_v2027_HR_Vault');
}

function hrChildFolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function hrSaveDataUrl_(folder, prefix, dataUrl) {
  var s = String(dataUrl || '');
  var m = s.match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return '';
  var mime = m[1].toLowerCase().trim();
  if (HR_ALLOWED_MIMES.indexOf(mime) === -1) return '';
  var bytes = Utilities.base64Decode(m[2]);
  if (bytes.length > 6 * 1024 * 1024) return '';
  var ext = mime.indexOf('pdf') !== -1 ? 'pdf' : (mime.indexOf('png') !== -1 ? 'png' : (mime.indexOf('webp') !== -1 ? 'webp' : 'jpg'));
  var f = folder.createFile(Utilities.newBlob(bytes, mime, hrSafeName_(prefix) + '.' + ext));
  return f.getUrl();
}

function hrReadJsonTable_(name, colIdx) {
  var sh = hrSheet_(name, HR_HEADERS[name] || ['json']);
  var rows = sh.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    try { out.push(JSON.parse(String(rows[i][colIdx] || '{}'))); } catch (e) {}
  }
  return out;
}

function hrReadLocks_() {
  var sh = hrSheet_('Payroll_Locks', ['monthKey', 'locked', 'lockedBy', 'updatedAt']);
  var rows = sh.getDataRange().getValues();
  var map = {};
  for (var i = 1; i < rows.length; i++) {
    var mk = String(rows[i][0] || '');
    if (mk) map[mk] = (String(rows[i][1]) === 'true' || rows[i][1] === true);
  }
  return map;
}

function hrWriteLocks_(lockedMonths, actor) {
  var sh = hrSheet_('Payroll_Locks', ['monthKey', 'locked', 'lockedBy', 'updatedAt']);
  sh.clearContents();
  sh.getRange(1, 1, 1, 4).setValues([['monthKey', 'locked', 'lockedBy', 'updatedAt']]);
  var now = new Date().toISOString();
  var keys = Object.keys(lockedMonths || {});
  if (keys.length) {
    var data = keys.map(function (k) { return [k, !!lockedMonths[k], String(actor || ''), now]; });
    sh.getRange(2, 1, data.length, 4).setValues(data);
  }
}

function hrSafeCell_(v) {
  var s = String(v == null ? '' : v);
  return (s && /^\s*[=+\-@\t\r]/.test(s)) ? ("'" + s) : s;
}

function hrCopyObj_(src, overrides) {
  var out = {};
  if (src && typeof src === 'object') {
    Object.keys(src).forEach(function (k) { out[k] = src[k]; });
  }
  if (overrides && typeof overrides === 'object') {
    Object.keys(overrides).forEach(function (k) { out[k] = overrides[k]; });
  }
  return out;
}

function hrAudit_(actor, action, detail) {
  hrSheet_('Audit_Log', HR_HEADERS.Audit_Log).appendRow([
    "'" + new Date().toISOString(), hrSafeCell_(actor), hrSafeCell_(action), hrSafeCell_(String(detail || '').slice(0, 300))
  ]);
}

function verifyEmployeeMinimal_(empId) {
  var target = String(empId || '').trim().toUpperCase();
  if (!target) return { ok: false, error: 'Employee ID required.' };
  var emps = hrReadJsonTable_('Employees', 4);
  for (var i = 0; i < emps.length; i++) {
    var e = emps[i];
    if (String(e.empId || '').toUpperCase() === target) {
      var c = e.compliance || {};
      return {
        ok: true,
        employee: {
          empId: String(e.empId).toUpperCase(),
          name: String(e.name || ''),
          category: String(e.category || ''),
          role: String(e.role || ''),
          dept: String(e.dept || ''),
          site: String(e.site || 'JTRWF Project'),
          bloodGroup: String(e.bloodGroup || ''),
          status: String(e.status || 'ACTIVE').toUpperCase(),
          policeStatus: String(c.policeStatus || 'Pending'),
          medicalStatus: String(c.medicalStatus || 'Pending'),
          certDue: String(c.certDue || ''),
          idExpiry: String(c.idExpiry || '')
        }
      };
    }
  }
  return { ok: false, error: 'Employee not found.' };
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  var action = String(p.action || 'health');
  if (action === 'health') return hrJson_({ ok: true, service: 'BALSONS_v2027_HR_DB' });
  // Public minimal read-only verification for QR scans (ZERO PII)
  if (action === 'verifyEmployee') return hrJson_(verifyEmployeeMinimal_(p.id || p.empId));

  if (!hrAuthorized_(p)) return hrJson_({ ok: false, error: 'Unauthorized.' });
  if (action === 'getAll') {
    var attRows = hrSheet_('Attendance', ['dateEmpKey', 'json', 'updatedAt']).getDataRange().getValues();
    var attendance = {};
    for (var i = 1; i < attRows.length; i++) {
      if (attRows[i][0]) {
        try { attendance[String(attRows[i][0])] = JSON.parse(String(attRows[i][1] || '{}')); } catch (err) {}
      }
    }
    return hrJson_({
      ok: true,
      employees: hrReadJsonTable_('Employees', 4),
      registrations: hrReadJsonTable_('Registrations', 4),
      attendance: attendance,
      leaves: hrReadJsonTable_('Leaves', 3),
      lockedMonths: hrReadLocks_()
    });
  }
  return hrJson_({ ok: false, error: 'Unknown GET action: ' + action });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var action = String(payload.action || '');

    // Public self-registration endpoint (hr-register.html)
    if (action === 'submit_registration' || action === 'submitRegistration') {
      var reg = payload.registration || payload;
      if (!reg || !reg.name) return hrJson_({ ok: false, error: 'Applicant name is required.' });
      var regId = String(reg.regId || ('REG-' + Date.now()));
      var regFolder = hrChildFolder_(hrChildFolder_(hrGetVaultRoot_(), '04_Pending_Registrations'), hrSafeName_(regId + '_' + reg.name));
      var fileUrls = {};
      if (reg.attachments && typeof reg.attachments === 'object') {
        Object.keys(reg.attachments).slice(0, 8).forEach(function (k) {
          var val = reg.attachments[k];
          var dataUrl = (val && val.dataUrl) ? val.dataUrl : (typeof val === 'string' && val.indexOf('data:') === 0 ? val : '');
          if (dataUrl) fileUrls[k] = hrSaveDataUrl_(regFolder, k, dataUrl);
        });
      }
      var stored = hrCopyObj_(reg, { regId: regId, status: 'Pending', driveFolderUrl: regFolder.getUrl(), driveFileUrls: fileUrls });
      hrSheet_('Registrations', HR_HEADERS.Registrations).appendRow([
        hrSafeCell_(regId), hrSafeCell_(reg.name), hrSafeCell_(reg.phone || ''), 'Pending', JSON.stringify(stored), "'" + new Date().toISOString()
      ]);
      hrAudit_('public', 'SUBMIT_REG', regId + ' ' + reg.name);
      return hrJson_({ ok: true, regId: regId, driveFolderUrl: regFolder.getUrl() });
    }

    if (!hrAuthorized_(payload)) return hrJson_({ ok: false, error: 'Unauthorized.' });

    if (action === 'upload_employee_docs') {
      var empId = String(payload.empId || '').trim().toUpperCase();
      if (!empId) return hrJson_({ ok: false, error: 'empId required.' });
      var catFolderName = HR_CAT_FOLDERS[payload.category] || '01_Monthly_Basis_Employees';
      var empFolder = hrChildFolder_(hrChildFolder_(hrGetVaultRoot_(), catFolderName), hrSafeName_(empId + '_' + (payload.name || 'Employee')));
      var urls = {};
      var docs = payload.docs || {};
      HR_DOC_SLOTS.forEach(function (slot) {
        var val = docs[slot];
        var dUrl = (val && val.dataUrl) ? val.dataUrl : (typeof val === 'string' && val.indexOf('data:') === 0 ? val : '');
        if (dUrl) urls[slot] = hrSaveDataUrl_(empFolder, empId + '_' + slot, dUrl);
      });
      hrAudit_(payload.actorUsername || 'hr', 'UPLOAD_DOCS', empId + ' (' + Object.keys(urls).length + ' files)');
      return hrJson_({ ok: true, empId: empId, driveFolderUrl: empFolder.getUrl(), driveFileUrls: urls });
    }

    if (action === 'syncAll') {
      var data = payload.data || payload;
      var now = new Date().toISOString();
      var updatedTabs = [];

      // Only overwrite tabs explicitly supplied in payload (prevents partial-payload data wipe!)
      if (Array.isArray(data.employees)) {
        var empSh = hrSheet_('Employees', HR_HEADERS.Employees);
        empSh.clearContents();
        empSh.getRange(1, 1, 1, 6).setValues([HR_HEADERS.Employees]);
        if (data.employees.length) {
          empSh.getRange(2, 1, data.employees.length, 6).setValues(data.employees.map(function (em) {
            return [hrSafeCell_(em.empId), hrSafeCell_(em.category), hrSafeCell_(em.name), hrSafeCell_(em.status || 'ACTIVE'), JSON.stringify(em), "'" + now];
          }));
        }
        updatedTabs.push('Employees:' + data.employees.length);
      }

      if (Array.isArray(data.registrations)) {
        var regSh = hrSheet_('Registrations', HR_HEADERS.Registrations);
        regSh.clearContents();
        regSh.getRange(1, 1, 1, 6).setValues([HR_HEADERS.Registrations]);
        if (data.registrations.length) {
          regSh.getRange(2, 1, data.registrations.length, 6).setValues(data.registrations.map(function (rg) {
            return [hrSafeCell_(rg.regId), hrSafeCell_(rg.name), hrSafeCell_(rg.phone), hrSafeCell_(rg.status || 'Pending'), JSON.stringify(rg), "'" + now];
          }));
        }
        updatedTabs.push('Registrations:' + data.registrations.length);
      }

      if (data.attendance && typeof data.attendance === 'object' && !Array.isArray(data.attendance)) {
        var attSh = hrSheet_('Attendance', HR_HEADERS.Attendance);
        attSh.clearContents();
        attSh.getRange(1, 1, 1, 3).setValues([HR_HEADERS.Attendance]);
        var attKeys = Object.keys(data.attendance);
        if (attKeys.length) {
          attSh.getRange(2, 1, attKeys.length, 3).setValues(attKeys.map(function (k) {
            return [hrSafeCell_(k), JSON.stringify(data.attendance[k]), "'" + now];
          }));
        }
        updatedTabs.push('Attendance:' + attKeys.length);
      }

      if (Array.isArray(data.leaves)) {
        var lvSh = hrSheet_('Leaves', HR_HEADERS.Leaves);
        lvSh.clearContents();
        lvSh.getRange(1, 1, 1, 5).setValues([HR_HEADERS.Leaves]);
        if (data.leaves.length) {
          lvSh.getRange(2, 1, data.leaves.length, 5).setValues(data.leaves.map(function (lv) {
            return [hrSafeCell_(lv.leaveId || lv.id), hrSafeCell_(lv.empId), hrSafeCell_(lv.status || 'Pending'), JSON.stringify(lv), "'" + now];
          }));
        }
        updatedTabs.push('Leaves:' + data.leaves.length);
      }

      if (data.lockedMonths && typeof data.lockedMonths === 'object' && !Array.isArray(data.lockedMonths)) {
        hrWriteLocks_(data.lockedMonths, payload.actorUsername || 'hr');
        updatedTabs.push('Locks:' + Object.keys(data.lockedMonths).length);
      }

      hrAudit_(payload.actorUsername || 'hr', 'SYNC_ALL', updatedTabs.join(', ') || 'no-op');
      return hrJson_({ ok: true, syncedAt: now, updatedTabs: updatedTabs, lockedMonths: hrReadLocks_() });
    }

    return hrJson_({ ok: false, error: 'Unknown POST action: ' + action });
  } catch (err) {
    return hrJson_({ ok: false, error: String((err && err.message) || err) });
  } finally {
    lock.releaseLock();
  }
}
