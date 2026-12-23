/* BALSONS Enterprise Command Portal v2027 — HR Manager Controller (Phase 4)
 * Guarantees:
 *   - Strict HR/Admin role guard (public registration & verify are separate files!)
 *   - Full editable workspace: Monthly, Daily Wages & dedicated Contract Employee tab
 *   - Persisted lockedMonths (fixed v3.0 drop bug!) verified via 6-digit user PIN (no hardcoded 1357!)
 *   - Store HOLD_EXIT exit-clearance integration + sanitized HR -> Gate bridge push
 *   - 6-slot Document Vault (aadhaar, pan, bank, cert, police, medical) + Drive sync
 */
(function (root) {
  'use strict';

  var cfg = root.BHLS.config;
  var schema = root.BHLS.schema;
  var storage = root.BHLS.storage;
  var idgen = root.BHLS.idgen;
  var csv = root.BHLS.csv;
  var auth = root.BHLS.auth.createAuthService(storage);
  var sync = root.BHLS.sync.createSyncClient({ store: storage });
  var I18N = root.BHLS.hrI18n || {};

  var guard = auth.guardPage('hr', root.location.pathname);
  if (!guard.allowed) {
    root.location.replace(guard.redirect);
    return;
  }
  var session = guard.session;
  var activeTab = 'dashboard';
  var paySub = 'monthly';
  var activeDocsEmpId = null;
  var draftDocs = {};
  var activeDadvEmpId = null;
  var activeXferEmpId = null;
  var reviewingRegId = null;

  function $(id) { return document.getElementById(id); }

  function toast(msg) {
    var old = $('hr-toast');
    if (old) old.remove();
    var el = document.createElement('div');
    el.id = 'hr-toast';
    el.className = 'toast';
    el.textContent = String(msg);
    document.body.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.remove(); }, 2800);
  }

  function loadHR() {
    var d = storage.defaults.hr();
    var raw = storage.get(cfg.STORAGE_KEYS.hr, d);
    return {
      employees: Array.isArray(raw.employees) ? raw.employees : [],
      registrations: Array.isArray(raw.registrations) ? raw.registrations : [],
      attendance: (raw.attendance && typeof raw.attendance === 'object') ? raw.attendance : {},
      leaves: Array.isArray(raw.leaves) ? raw.leaves : [],
      lockedMonths: (raw.lockedMonths && typeof raw.lockedMonths === 'object') ? raw.lockedMonths : {},
      payMonth: raw.payMonth || d.payMonth,
      epfCap15k: raw.epfCap15k !== false
    };
  }

  function saveHR(hr) {
    var res = storage.set(cfg.STORAGE_KEYS.hr, hr);
    if (!res.ok) toast(res.error || 'Storage full — sync docs to Drive Vault!');
    return res;
  }

  function getHoldMap() {
    var st = storage.get(cfg.STORAGE_KEYS.store, storage.defaults.store());
    var br = storage.get(cfg.STORAGE_KEYS.bridge, storage.defaults.bridge());
    var map = {};
    schema.computeExitClearanceHolds(st.loans || []).forEach(function (h) { map[h.empId] = h.openToolsCount; });
    (br.store_to_hr || []).forEach(function (h) {
      if (h && h.empId && map[String(h.empId).toUpperCase()] == null) {
        map[String(h.empId).toUpperCase()] = Number(h.openToolsCount || 0);
      }
    });
    return map;
  }

  function countDaysForMonth(hr, empId, ym) {
    var days = 0, ot = 0;
    Object.keys(hr.attendance).forEach(function (k) {
      if (k.indexOf(ym + '-') === 0 && k.slice(11) === empId) {
        var r = hr.attendance[k] || {};
        if (r.status === 'P') days += 1;
        else if (r.status === 'H') days += 0.5;
        ot += Number(r.ot || 0);
      }
    });
    return { days: days, ot: ot };
  }

  function switchTab(t) {
    activeTab = t;
    document.querySelectorAll('.hr-tab').forEach(function (s) {
      s.classList.toggle('hidden', s.id !== 'tab-' + t);
    });
    document.querySelectorAll('[data-hr-tab]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-hr-tab') === t);
    });
    renderActive();
  }

  function renderBadges(hr) {
    var pend = hr.registrations.filter(function (r) { return r.status === 'Pending'; }).length;
    var b = $('badge-pend-reg');
    if (b) { b.textContent = String(pend); b.classList.toggle('hidden', pend === 0); }
  }

  // ---------- TAB 1: DASHBOARD ----------
  function renderDashboard(hr) {
    var active = hr.employees.filter(function (e) { return e.status === 'ACTIVE'; });
    var m = active.filter(function (e) { return e.category === 'Monthly Basis'; }).length;
    var d = active.filter(function (e) { return e.category === 'Daily Wages Basis'; }).length;
    var c = active.filter(function (e) { return e.category === 'Contract Employee'; }).length;
    var pend = hr.registrations.filter(function (r) { return r.status === 'Pending'; }).length;
    var holdMap = getHoldMap();
    var holds = Object.keys(holdMap).filter(function (k) { return holdMap[k] > 0; }).length;
    var radar = schema.computeExpiryRadar(schema.todayISO(), { employees: hr.employees });
    var expItems = radar.expired.concat(radar.d7, radar.d15, radar.d30);

    $('kpi-hr-total').textContent = String(active.length);
    $('kpi-hr-split').textContent = m + ' M · ' + d + ' D · ' + c + ' C';
    $('kpi-hr-reg').textContent = String(pend);
    $('kpi-hr-exp').textContent = String(expItems.length);
    $('kpi-hr-holds').textContent = String(holds);

    var rows = [];
    Object.keys(holdMap).forEach(function (eid) {
      if (holdMap[eid] <= 0) return;
      var emp = hr.employees.find(function (e) { return e.empId === eid; });
      rows.push('<tr><td class="mono">' + schema.esc(eid) + '</td><td>' + schema.esc((emp && emp.name) || 'Employee') + '</td>' +
        '<td>' + schema.esc(holdMap[eid] + ' unreturned Store tool(s)') + '</td><td>—</td><td><span class="badge b-bad">HOLD EXIT</span></td></tr>');
    });
    expItems.forEach(function (it) {
      var cls = it.daysLeft < 0 ? 'b-bad' : 'b-warn';
      rows.push('<tr><td class="mono">' + schema.esc(it.ref) + '</td><td>' + schema.esc(it.label) + '</td>' +
        '<td>Compliance Expiry</td><td class="mono">' + schema.esc(it.dueDate) + '</td>' +
        '<td><span class="badge ' + cls + '">' + (it.daysLeft < 0 ? ('EXPIRED ' + Math.abs(it.daysLeft) + 'd') : (it.daysLeft + 'd left')) + '</span></td></tr>');
    });
    $('hr-alerts-body').innerHTML = rows.length ? rows.join('') : '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:14px;">All clear — no compliance alerts or tool holds.</td></tr>';
  }

  // ---------- TAB 2: REGISTRATIONS INBOX ----------
  function renderShareUrl() {
    var sel = $('share-lang');
    if (!sel.options.length) {
      sel.innerHTML = Object.keys(I18N).map(function (k) {
        return '<option value="' + schema.esc(k) + '">' + schema.esc(I18N[k].native + ' (' + I18N[k].enName + ')') + '</option>';
      }).join('');
    }
    var base = root.location.href.split('?')[0].replace(/hr\.html$/i, 'hr-register.html');
    var appCfg = storage.get(cfg.STORAGE_KEYS.config, {}) || {};
    var hrEp = (appCfg.endpoints && appCfg.endpoints.hr) || '';
    var lang = sel.value || 'en';
    $('share-url').value = base + '?lang=' + encodeURIComponent(lang) + (hrEp ? ('&sync=' + encodeURIComponent(hrEp)) : '');
  }

  function renderRegistrations(hr) {
    renderShareUrl();
    var regs = hr.registrations.slice().reverse();
    $('reg-inbox-body').innerHTML = regs.length ? regs.map(function (r) {
      var att = r.attachments || {};
      var docCnt = ['aadhaar', 'pan', 'bank', 'cert'].filter(function (k) { return !!att[k]; }).length;
      var stCls = r.status === 'Approved' ? 'b-ok' : (r.status === 'Rejected' ? 'b-bad' : 'b-warn');
      return '<tr><td class="mono">' + schema.esc(r.regId) + '</td>' +
        '<td><strong>' + schema.esc(r.name) + '</strong><div style="font-size:11px;color:var(--text-muted);">' + schema.esc(r.phone || '-') + '</div></td>' +
        '<td>' + schema.esc(r.role || '-') + '<div style="font-size:11px;color:var(--text-muted);">' + schema.esc(r.dept || '-') + '</div></td>' +
        '<td class="mono">' + docCnt + '/4</td>' +
        '<td><span class="badge ' + stCls + '">' + schema.esc(r.status || 'Pending') + '</span></td>' +
        '<td><button type="button" class="btn btn-sm btn-primary" data-rev-id="' + schema.esc(r.regId) + '">Review</button></td></tr>';
    }).join('') : '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:16px;">No registrations received yet.</td></tr>';
  }

  function openRegReview(regId) {
    var hr = loadHR();
    var r = hr.registrations.find(function (x) { return x.regId === regId; });
    if (!r) return;
    reviewingRegId = regId;
    $('rev-title').textContent = 'Review: ' + r.name + ' (' + r.regId + ')';
    $('rev-body').innerHTML =
      '<div class="tbl-wrap"><table><tbody>' +
        '<tr><th>Applicant</th><td>' + schema.esc(r.name) + ' (S/o ' + schema.esc(r.fatherName || '-') + ')</td></tr>' +
        '<tr><th>Phone / Blood</th><td>' + schema.esc(r.phone || '-') + ' / ' + schema.esc(r.bloodGroup || '-') + '</td></tr>' +
        '<tr><th>Trade / Dept</th><td>' + schema.esc(r.role || '-') + ' · ' + schema.esc(r.dept || '-') + '</td></tr>' +
        '<tr><th>Address</th><td>' + schema.esc(r.address || '-') + '</td></tr>' +
      '</tbody></table></div>' +
      '<div class="grid-3">' +
        '<div class="fg"><label>Assign Category *</label><select id="rev-cat"><option>Monthly Basis</option><option>Daily Wages Basis</option><option>Contract Employee</option></select></div>' +
        '<div class="fg"><label>Contractor (if Contract)</label><input id="rev-con" placeholder="Contractor Name" /></div>' +
        '<div class="fg"><label>Work Order (if Contract)</label><input id="rev-wo" placeholder="WO-..." /></div>' +
      '</div>' +
      '<div class="btn-row" style="justify-content:flex-end;">' +
        '<button type="button" class="btn btn-danger" id="btn-rev-reject">Reject</button>' +
        '<button type="button" class="btn btn-primary" id="btn-rev-approve">Approve &amp; Assign ID</button>' +
      '</div>';
    $('modal-reg').classList.remove('hidden');

    $('btn-rev-approve').addEventListener('click', function () {
      var hr2 = loadHR();
      var rec = hr2.registrations.find(function (x) { return x.regId === reviewingRegId; });
      if (!rec) return;
      var cat = $('rev-cat').value;
      var empId = idgen.nextEmpId(hr2.employees, cat);
      var emp = schema.createEmployee({
        empId: empId,
        category: cat,
        name: rec.name,
        fatherName: rec.fatherName,
        dob: rec.dob,
        gender: rec.gender,
        bloodGroup: rec.bloodGroup,
        phone: rec.phone,
        emergencyContact: rec.emergencyContact,
        address: rec.address,
        role: rec.role,
        dept: rec.dept,
        site: rec.site || 'JTRWF Project',
        contractorName: $('rev-con').value.trim(),
        workOrder: $('rev-wo').value.trim(),
        status: 'ACTIVE',
        kyc: { aadhaar: rec.aadhaar, pan: rec.pan, uan: rec.uan, esic: rec.esic, bankName: rec.bankName, bankAcc: rec.bankAcc, ifsc: rec.ifsc },
        compliance: { certType: rec.certType, certDue: rec.certDue },
        docs: {
          aadhaar: (rec.attachments && rec.attachments.aadhaar) || null,
          pan: (rec.attachments && rec.attachments.pan) || null,
          bank: (rec.attachments && rec.attachments.bank) || null,
          cert: (rec.attachments && rec.attachments.cert) || null
        },
        photoUrl: (rec.attachments && rec.attachments.photo) || ''
      });
      hr2.employees.push(emp);
      rec.status = 'Approved';
      rec.assignedEmpId = empId;
      saveHR(hr2);
      $('modal-reg').classList.add('hidden');
      toast('Approved! Assigned ID ' + empId);
      renderActive();
    });

    $('btn-rev-reject').addEventListener('click', function () {
      var hr2 = loadHR();
      var rec = hr2.registrations.find(function (x) { return x.regId === reviewingRegId; });
      if (rec) { rec.status = 'Rejected'; saveHR(hr2); }
      $('modal-reg').classList.add('hidden');
      toast('Registration rejected.');
      renderActive();
    });
  }

  // ---------- TAB 3: DIRECTORY ----------
  function renderDirectory(hr) {
    var q = ($('dir-search').value || '').trim().toLowerCase();
    var fc = $('dir-cat').value;
    var fs = $('dir-status').value;
    var holdMap = getHoldMap();
    var list = hr.employees.filter(function (e) {
      if (fc !== 'ALL' && e.category !== fc) return false;
      if (fs !== 'ALL' && e.status !== fs) return false;
      if (q && [e.empId, e.name, e.role, e.dept, e.contractorName, e.workOrder].join(' ').toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    $('dir-tbody').innerHTML = list.length ? list.map(function (e) {
      var hold = holdMap[e.empId] || 0;
      var c = e.compliance || {};
      var polCls = /verified/i.test(c.policeStatus) ? 'b-ok' : (/expired/i.test(c.policeStatus) ? 'b-bad' : 'b-warn');
      var medCls = /fit/i.test(c.medicalStatus) ? 'b-ok' : (/expired/i.test(c.medicalStatus) ? 'b-bad' : 'b-warn');
      var stBadge = hold > 0 ? '<span class="badge b-bad">HOLD EXIT (' + hold + ')</span>'
        : '<span class="badge ' + (e.status === 'ACTIVE' ? 'b-ok' : 'b-warn') + '">' + schema.esc(e.status) + '</span>';
      return '<tr><td class="mono" style="font-weight:700;">' + schema.esc(e.empId) + '</td>' +
        '<td><strong>' + schema.esc(e.name) + '</strong><div style="font-size:11px;color:var(--text-muted);">' + schema.esc(e.role) + (e.contractorName ? ' · ' + schema.esc(e.contractorName) : '') + '</div></td>' +
        '<td><span class="badge b-teal">' + schema.esc(e.category) + '</span></td>' +
        '<td><span class="badge ' + polCls + '">Pol: ' + schema.esc(c.policeStatus || 'Pending') + '</span> <span class="badge ' + medCls + '">Med: ' + schema.esc(c.medicalStatus || 'Pending') + '</span></td>' +
        '<td>' + stBadge + '</td>' +
        '<td class="btn-row">' +
          '<button type="button" class="btn btn-sm" data-emp-edit="' + schema.esc(e.empId) + '">Edit</button>' +
          '<button type="button" class="btn btn-sm" data-emp-docs="' + schema.esc(e.empId) + '">Docs</button>' +
          '<button type="button" class="btn btn-sm" data-emp-idcard="' + schema.esc(e.empId) + '">ID</button>' +
          '<button type="button" class="btn btn-sm" data-emp-xfer="' + schema.esc(e.empId) + '">Site</button>' +
        '</td></tr>';
    }).join('') : '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:16px;">No employees match your filter. Click "+ Add Employee" to start.</td></tr>';
  }

  function openEmpModal(empId) {
    var hr = loadHR();
    var e = empId ? hr.employees.find(function (x) { return x.empId === empId; }) : null;
    $('emp-modal-title').textContent = e ? ('Edit ' + e.empId) : 'Add Employee';
    $('emp-edit-id').value = e ? e.empId : '';
    $('emp-cat').value = e ? e.category : 'Monthly Basis';
    $('emp-name').value = e ? e.name : '';
    $('emp-status').value = e ? e.status : 'ACTIVE';
    $('emp-role').value = e ? e.role : '';
    $('emp-dept').value = e ? e.dept : cfg.HR_DEPTS[0];
    $('emp-site').value = e ? e.site : 'JTRWF Project';
    $('emp-phone').value = e ? e.phone : '';
    $('emp-blood').value = e ? e.bloodGroup : '';
    $('emp-doj').value = e ? e.joinDate : schema.todayISO();
    $('emp-contractor').value = e ? e.contractorName : '';
    $('emp-wo').value = e ? e.workOrder : '';
    var cp = (e && e.compensation) || {};
    $('emp-basic').value = cp.basic || '';
    $('emp-da').value = cp.da || '';
    $('emp-hra').value = cp.hra || '';
    $('emp-allow').value = cp.allowance || '';
    $('emp-daily-rate').value = cp.dailyRate || '';
    $('emp-bata').value = cp.bata || '';
    $('emp-contract-rate').value = cp.contractRate || '';
    $('emp-adv').value = cp.advance || '';
    $('emp-tds').value = cp.tds || '';
    var ky = (e && e.kyc) || {};
    $('emp-bank-name').value = ky.bankName || '';
    $('emp-bank-acc').value = ky.bankAcc || '';
    $('emp-ifsc').value = ky.ifsc || '';
    var cm = (e && e.compliance) || {};
    $('emp-cert-due').value = cm.certDue || '';
    $('emp-id-exp').value = cm.idExpiry || '';
    $('modal-emp').classList.remove('hidden');
  }

  // ---------- 6-SLOT DOCS MODAL ----------
  function openDocsModal(empId) {
    var hr = loadHR();
    var e = hr.employees.find(function (x) { return x.empId === empId; });
    if (!e) return;
    activeDocsEmpId = empId;
    var c = e.compliance || {};
    $('docs-title').textContent = 'Document Vault — ' + e.empId + ' ' + e.name;
    $('doc-pol-status').value = c.policeStatus || 'Pending';
    $('doc-pol-ref').value = c.policeRef || '';
    $('doc-pol-exp').value = c.policeExpiry || '';
    $('doc-med-status').value = c.medicalStatus || 'Pending';
    $('doc-med-clinic').value = c.medicalClinic || '';
    $('doc-med-exp').value = c.medicalExpiry || '';
    draftDocs = Object.assign({}, e.docs || {});

    $('docs-slots-grid').innerHTML = cfg.HR_DOC_SLOTS.map(function (slot) {
      var has = !!draftDocs[slot];
      return '<div class="doc-box"><strong>' + schema.esc(slot.toUpperCase()) + '</strong>' +
        '<span class="badge ' + (has ? 'b-ok' : 'b-gray') + '" id="dstat-' + slot + '">' + (has ? 'Attached' : 'Empty') + '</span>' +
        '<input type="file" data-doc-slot="' + slot + '" accept="image/jpeg,image/png,image/webp,application/pdf" /></div>';
    }).join('');
    $('modal-docs').classList.remove('hidden');
  }

  // ---------- TAB 4: ATTENDANCE ----------
  function renderAttendance(hr) {
    var dt = $('att-date').value || schema.todayISO();
    $('att-date').value = dt;
    var fc = $('att-cat').value;
    var list = hr.employees.filter(function (e) {
      return e.status === 'ACTIVE' && (fc === 'ALL' || e.category === fc);
    });
    $('att-tbody').innerHTML = list.length ? list.map(function (e) {
      var rec = hr.attendance[dt + '|' + e.empId] || { status: '', ot: 0 };
      return '<tr><td class="mono">' + schema.esc(e.empId) + '</td><td><strong>' + schema.esc(e.name) + '</strong></td>' +
        '<td><span class="badge b-teal">' + schema.esc(e.category) + '</span></td>' +
        '<td><select data-att-st="' + schema.esc(e.empId) + '" style="width:110px;">' +
          ['', 'P', 'A', 'H', 'L'].map(function (s) {
            return '<option value="' + s + '"' + (rec.status === s ? ' selected' : '') + '>' + (s || '—') + '</option>';
          }).join('') +
        '</select></td>' +
        '<td><input type="number" class="inline-num" min="0" max="16" step="0.5" data-att-ot="' + schema.esc(e.empId) + '" value="' + schema.esc(rec.ot || 0) + '" /></td></tr>';
    }).join('') : '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:16px;">No active employees in selected category.</td></tr>';
  }

  // ---------- TAB 5: 3-ENGINE PAYROLL & BILLING ----------
  function renderPayroll(hr) {
    $('pay-month').value = hr.payMonth;
    $('chk-epf-cap').checked = hr.epfCap15k !== false;
    var locked = !!(hr.lockedMonths && hr.lockedMonths[hr.payMonth]);
    $('pay-lock-badge').textContent = locked ? 'LOCKED' : 'UNLOCKED';
    $('pay-lock-badge').className = 'badge ' + (locked ? 'b-bad' : 'b-ok');
    $('btn-toggle-pay-lock').textContent = locked ? 'Unlock Month' : 'Lock Month';

    ['monthly', 'daily', 'contract'].forEach(function (k) {
      $('pay-sub-' + k).classList.toggle('hidden', paySub !== k);
    });
    document.querySelectorAll('[data-pay-sub]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-pay-sub') === paySub);
    });

    var active = hr.employees.filter(function (e) { return e.status === 'ACTIVE'; });

    // 1. Monthly Basis
    $('pay-monthly-body').innerHTML = active.filter(function (e) { return e.category === 'Monthly Basis'; }).map(function (e) {
      var r = schema.calcMonthlyPayroll(e, hr.epfCap15k !== false);
      return '<tr><td class="mono">' + schema.esc(e.empId) + '</td><td><strong>' + schema.esc(e.name) + '</strong></td>' +
        '<td class="mono">₹' + r.gross.toLocaleString('en-IN') + '</td>' +
        '<td class="mono">₹' + r.epf.toLocaleString('en-IN') + '</td>' +
        '<td class="mono">₹' + r.esi.toLocaleString('en-IN') + '</td>' +
        '<td class="mono">₹' + r.pt.toLocaleString('en-IN') + '</td>' +
        '<td class="mono">₹' + (r.adv + r.tds).toLocaleString('en-IN') + '</td>' +
        '<td class="mono" style="font-weight:800;color:var(--bhls-teal);">₹' + r.net.toLocaleString('en-IN') + '</td>' +
        '<td><button type="button" class="btn btn-sm" data-slip-id="' + schema.esc(e.empId) + '">Slip</button></td></tr>';
    }).join('') || '<tr><td colspan="9" style="text-align:center;color:var(--text-muted);padding:14px;">No Monthly Basis employees.</td></tr>';

    // 2. Daily Wages Basis
    $('pay-daily-body').innerHTML = active.filter(function (e) { return e.category === 'Daily Wages Basis'; }).map(function (e) {
      var dt = countDaysForMonth(hr, e.empId, hr.payMonth);
      var r = schema.calcDailyPayroll(e, dt.days, hr.payMonth);
      return '<tr><td class="mono">' + schema.esc(e.empId) + '</td><td><strong>' + schema.esc(e.name) + '</strong></td>' +
        '<td class="mono">' + r.days + '</td>' +
        '<td class="mono">₹' + r.gross.toLocaleString('en-IN') + '</td>' +
        '<td class="mono">₹' + r.adv.toLocaleString('en-IN') + ' <button type="button" class="btn btn-sm" data-dadv-id="' + schema.esc(e.empId) + '"' + (locked ? ' disabled' : '') + '>D1–31</button></td>' +
        '<td class="mono">₹' + r.opening.toLocaleString('en-IN') + '</td>' +
        '<td><input type="number" min="0" class="inline-num" data-paid-id="' + schema.esc(e.empId) + '" value="' + r.paidAmt + '"' + (locked ? ' disabled' : '') + ' /></td>' +
        '<td class="mono" style="font-weight:800;">₹' + r.closing.toLocaleString('en-IN') + '</td>' +
        '<td><button type="button" class="btn btn-sm" data-slip-id="' + schema.esc(e.empId) + '">Slip</button></td></tr>';
    }).join('') || '<tr><td colspan="9" style="text-align:center;color:var(--text-muted);padding:14px;">No Daily Wages employees.</td></tr>';

    // 3. Contract Employee (Dedicated 3rd Tab)
    $('pay-contract-body').innerHTML = active.filter(function (e) { return e.category === 'Contract Employee'; }).map(function (e) {
      var dt = countDaysForMonth(hr, e.empId, hr.payMonth);
      var r = schema.calcContractBilling(e, dt.days, hr.payMonth);
      return '<tr><td class="mono">' + schema.esc(e.empId) + '</td>' +
        '<td><strong>' + schema.esc(e.name) + '</strong><div style="font-size:11px;color:var(--text-muted);">' + schema.esc(e.contractorName || '-') + (e.workOrder ? ' · ' + schema.esc(e.workOrder) : '') + '</div></td>' +
        '<td class="mono">' + r.days + '</td>' +
        '<td><input type="number" min="0" class="inline-num" data-con-field="contractRate" data-con-id="' + schema.esc(e.empId) + '" value="' + r.rate + '"' + (locked ? ' disabled' : '') + ' /></td>' +
        '<td class="mono">₹' + r.gross.toLocaleString('en-IN') + '</td>' +
        '<td><input type="number" min="0" class="inline-num" data-con-field="advance" data-con-id="' + schema.esc(e.empId) + '" value="' + r.adv + '"' + (locked ? ' disabled' : '') + ' /></td>' +
        '<td><input type="number" min="0" class="inline-num" data-con-field="tds" data-con-id="' + schema.esc(e.empId) + '" value="' + r.tds + '"' + (locked ? ' disabled' : '') + ' /></td>' +
        '<td><input type="number" min="0" class="inline-num" data-paid-id="' + schema.esc(e.empId) + '" value="' + r.paidAmt + '"' + (locked ? ' disabled' : '') + ' /></td>' +
        '<td class="mono" style="font-weight:800;">₹' + r.balance.toLocaleString('en-IN') + '</td>' +
        '<td><button type="button" class="btn btn-sm" data-slip-id="' + schema.esc(e.empId) + '">Slip</button></td></tr>';
    }).join('') || '<tr><td colspan="10" style="text-align:center;color:var(--text-muted);padding:14px;">No Contract Employees yet.</td></tr>';
  }

  // ---------- TAB 6: LEAVES & CERTS ----------
  function renderLeaves(hr) {
    $('lv-emp').innerHTML = hr.employees.map(function (e) {
      return '<option value="' + schema.esc(e.empId) + '">' + schema.esc(e.empId + ' — ' + e.name) + '</option>';
    }).join('');
    $('lv-tbody').innerHTML = hr.leaves.length ? hr.leaves.slice().reverse().map(function (lv) {
      var cls = lv.status === 'Approved' ? 'b-ok' : (lv.status === 'Rejected' ? 'b-bad' : 'b-warn');
      return '<tr><td class="mono">' + schema.esc(lv.empId) + '</td><td class="mono">' + schema.esc(lv.from + ' → ' + lv.to) + '</td>' +
        '<td>' + schema.esc(lv.type) + '</td><td>' + schema.esc(lv.reason || '-') + '</td>' +
        '<td><span class="badge ' + cls + '">' + schema.esc(lv.status) + '</span></td>' +
        '<td class="btn-row"><button type="button" class="btn btn-sm btn-primary" data-lv-act="Approved" data-lv-id="' + schema.esc(lv.leaveId) + '">Approve</button>' +
        '<button type="button" class="btn btn-sm btn-danger" data-lv-act="Rejected" data-lv-id="' + schema.esc(lv.leaveId) + '">Reject</button></td></tr>';
    }).join('') : '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:14px;">No leave requests logged.</td></tr>';

    $('certs-tbody').innerHTML = hr.employees.length ? hr.employees.map(function (e) {
      var c = e.compliance || {};
      return '<tr><td class="mono">' + schema.esc(e.empId) + '</td><td>' + schema.esc(e.name) + '</td>' +
        '<td class="mono">' + schema.esc(c.certDue || '-') + '</td>' +
        '<td class="mono">' + schema.esc(c.policeExpiry || '-') + '</td>' +
        '<td class="mono">' + schema.esc(c.medicalExpiry || '-') + '</td>' +
        '<td class="mono">' + schema.esc(c.idExpiry || '-') + '</td></tr>';
    }).join('') : '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:14px;">No employees yet.</td></tr>';
  }

  // ---------- PRINTABLES: 62×96mm ID CARD & SLIPS ----------
  function buildIdCardHtml(e, idx) {
    var c = e.compliance || {};
    var pill = e.category === 'Daily Wages Basis' ? '#D97706' : (e.category === 'Contract Employee' ? '#b91c1c' : '#0396AF');
    return '<div class="id-card-pair">' +
      '<div class="id-card" style="padding:4mm;font-family:Inter,sans-serif;display:flex;flex-direction:column;justify-content:space-between;">' +
        '<div style="text-align:center;border-bottom:0.4mm solid #003B47;padding-bottom:2mm;">' +
          '<img src="./assets/logo.png" style="height:8mm;margin:0 auto 1mm;" alt="BALSONS" />' +
          '<div style="font-size:6pt;font-weight:800;color:#003B47;">JTRWF PROJECT &bull; IDENTITY CARD</div>' +
        '</div>' +
        '<div style="text-align:center;">' +
          (e.photoUrl ? '<img src="' + schema.esc(e.photoUrl) + '" style="width:22mm;height:26mm;object-fit:cover;margin:0 auto 2mm;border:0.35mm solid #003B47;border-radius:1.5mm;" />' : '<div style="width:22mm;height:26mm;margin:0 auto 2mm;border:0.35mm dashed #94a3b8;display:flex;align-items:center;justify-content:center;font-size:6pt;">PHOTO</div>') +
          '<div style="font-size:9pt;font-weight:900;color:#003B47;">' + schema.esc(e.name) + '</div>' +
          '<div style="font-size:6.5pt;color:#475569;">' + schema.esc(e.role || '') + '</div>' +
          '<div style="display:inline-block;margin-top:1.5mm;padding:0.6mm 2.5mm;border-radius:99px;background:' + pill + ';color:#fff;font-size:5.5pt;font-weight:800;">' + schema.esc(e.category) + '</div>' +
          '<div style="font-family:monospace;font-size:7.5pt;font-weight:800;margin-top:1.5mm;">' + schema.esc(e.empId) + '</div>' +
        '</div>' +
        '<div style="font-size:5.5pt;color:#475569;text-align:center;border-top:0.3mm solid #cbd5e1;padding-top:1.5mm;">Blood: <strong>' + schema.esc(e.bloodGroup || '-') + '</strong> &bull; Site: ' + schema.esc(e.site || 'JTRWF') + '</div>' +
      '</div>' +
      '<div class="id-card" style="padding:4mm;font-family:Inter,sans-serif;display:flex;flex-direction:column;justify-content:space-between;align-items:center;">' +
        '<div style="font-size:6.5pt;font-weight:800;color:#003B47;">SCAN TO VERIFY</div>' +
        '<div id="id-qr-' + idx + '" style="width:28mm;height:28mm;"></div>' +
        '<div style="width:100%;font-size:5.6pt;line-height:1.4;border-top:0.3mm solid #cbd5e1;padding-top:1.5mm;">' +
          '<div><strong>Dept:</strong> ' + schema.esc(e.dept || '-') + '</div>' +
          '<div><strong>Police:</strong> ' + schema.esc(c.policeStatus || 'Pending') + '</div>' +
          '<div><strong>Medical:</strong> ' + schema.esc(c.medicalStatus || 'Pending') + '</div>' +
          '<div><strong>Valid Till:</strong> ' + schema.esc(c.idExpiry || '31 Dec next yr') + '</div>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function printIdCards(list) {
    if (!list.length) { toast('No employees to print.'); return; }
    var surf = $('print-surface');
    surf.innerHTML = list.map(function (e, i) { return buildIdCardHtml(e, i); }).join('');
    var base = root.location.href.split('?')[0].replace(/hr\.html$/i, 'hr-verify.html');
    list.forEach(function (e, i) {
      var box = document.getElementById('id-qr-' + i);
      if (box && typeof root.QRCode !== 'undefined') {
        new root.QRCode(box, { text: base + '?id=' + encodeURIComponent(e.empId), width: 105, height: 105 });
      }
    });
    setTimeout(function () { root.print(); }, 180);
  }

  function printSlip(empId) {
    var hr = loadHR();
    var e = hr.employees.find(function (x) { return x.empId === empId; });
    if (!e) return;
    var dt = countDaysForMonth(hr, e.empId, hr.payMonth);
    var body = '';
    if (e.category === 'Monthly Basis') {
      var m = schema.calcMonthlyPayroll(e, hr.epfCap15k !== false);
      body = '<tr><th>Gross</th><td>₹' + m.gross.toLocaleString('en-IN') + '</td></tr>' +
        '<tr><th>EPF (12%) / ESI / PT</th><td>₹' + m.epf + ' / ₹' + m.esi + ' / ₹' + m.pt + '</td></tr>' +
        '<tr><th>Advance / TDS</th><td>₹' + m.adv + ' / ₹' + m.tds + '</td></tr>' +
        '<tr><th>Net Payable</th><td><strong>₹' + m.net.toLocaleString('en-IN') + '</strong></td></tr>';
    } else if (e.category === 'Daily Wages Basis') {
      var d = schema.calcDailyPayroll(e, dt.days, hr.payMonth);
      body = '<tr><th>Days / Rate / Bata</th><td>' + d.days + ' / ₹' + d.rate + ' / ₹' + d.bata + '</td></tr>' +
        '<tr><th>Gross Wages</th><td>₹' + d.gross.toLocaleString('en-IN') + '</td></tr>' +
        '<tr><th>Total Advance (D1–31 + Inst)</th><td>₹' + d.adv.toLocaleString('en-IN') + '</td></tr>' +
        '<tr><th>Closing Balance</th><td><strong>₹' + d.closing.toLocaleString('en-IN') + '</strong></td></tr>';
    } else {
      var cb = schema.calcContractBilling(e, dt.days, hr.payMonth);
      body = '<tr><th>Contractor / WO</th><td>' + schema.esc(e.contractorName || '-') + ' / ' + schema.esc(e.workOrder || '-') + '</td></tr>' +
        '<tr><th>Days / Rate</th><td>' + cb.days + ' / ₹' + cb.rate + '</td></tr>' +
        '<tr><th>Gross / Adv / TDS</th><td>₹' + cb.gross + ' / ₹' + cb.adv + ' / ₹' + cb.tds + '</td></tr>' +
        '<tr><th>Net Balance</th><td><strong>₹' + cb.balance.toLocaleString('en-IN') + '</strong></td></tr>';
    }
    $('print-surface').innerHTML =
      '<div style="font-family:Inter,sans-serif;max-width:700px;margin:0 auto;border:1px solid #003B47;padding:16px;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #003B47;padding-bottom:8px;margin-bottom:12px;">' +
          '<img src="./assets/logo.png" style="height:36px;" alt="BALSONS" />' +
          '<div style="text-align:right;"><strong>' + schema.esc(e.category) + ' Slip</strong><div>' + schema.esc(hr.payMonth) + '</div></div>' +
        '</div>' +
        '<div style="margin-bottom:10px;"><strong>' + schema.esc(e.name) + '</strong> (' + schema.esc(e.empId) + ') &bull; ' + schema.esc(e.role) + '</div>' +
        '<table style="width:100%;border-collapse:collapse;" border="1" cellpadding="6">' + body + '</table>' +
      '</div>';
    setTimeout(function () { root.print(); }, 150);
  }

  function renderActive() {
    var hr = loadHR();
    renderBadges(hr);
    if (activeTab === 'dashboard') renderDashboard(hr);
    if (activeTab === 'registrations') renderRegistrations(hr);
    if (activeTab === 'directory') renderDirectory(hr);
    if (activeTab === 'attendance') renderAttendance(hr);
    if (activeTab === 'payroll') renderPayroll(hr);
    if (activeTab === 'leaves') renderLeaves(hr);
  }

  function startIdleWatcher() {
    var lastTouch = Date.now();
    var upd = function () {
      var s = auth.getSession();
      if (!s) { root.location.replace('./index.html'); return; }
      var idleMs = Math.max(2, Math.min(120, Number(s.idleMinutes || 15))) * 60000;
      var rem = Math.max(0, Math.round((s.lastActive + idleMs - Date.now()) / 1000));
      $('hdr-idle').textContent = 'Auto-lock ' + String(Math.floor(rem / 60)).padStart(2, '0') + ':' + String(rem % 60).padStart(2, '0');
      if (rem <= 0) { auth.logout(); root.location.replace('./index.html'); }
    };
    ['click', 'keydown', 'touchstart'].forEach(function (ev) {
      document.addEventListener(ev, function () {
        var now = Date.now();
        if (now - lastTouch < 5000) return;
        lastTouch = now;
        if (!auth.touchSession(now)) root.location.replace('./index.html');
      }, { passive: true });
    });
    root.addEventListener('storage', function (e) {
      if (e && (e.key === cfg.STORAGE_KEYS.store || e.key === cfg.STORAGE_KEYS.bridge)) renderActive();
    });
    upd();
    setInterval(upd, 1000);
  }

  document.addEventListener('DOMContentLoaded', function () {
    $('hdr-user').textContent = session.username;
    if (session.role === 'admin') $('hdr-back-admin').classList.remove('hidden');
    $('emp-dept').innerHTML = cfg.HR_DEPTS.map(function (d) { return '<option>' + schema.esc(d) + '</option>'; }).join('');

    document.querySelectorAll('[data-hr-tab]').forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-hr-tab')); });
    });
    document.querySelectorAll('[data-close]').forEach(function (b) {
      b.addEventListener('click', function () { $(b.getAttribute('data-close')).classList.add('hidden'); });
    });
    document.querySelectorAll('[data-pay-sub]').forEach(function (b) {
      b.addEventListener('click', function () { paySub = b.getAttribute('data-pay-sub'); renderPayroll(loadHR()); });
    });

    $('btn-lock').addEventListener('click', async function () { await auth.logoutServer(sync); root.location.replace('./index.html'); });
    $('btn-open-add-emp').addEventListener('click', function () { openEmpModal(''); });
    $('btn-dir-add').addEventListener('click', function () { openEmpModal(''); });

    // Save Employee
    $('form-emp').addEventListener('submit', function (e) {
      e.preventDefault();
      var hr = loadHR();
      var editId = $('emp-edit-id').value.trim();
      var cat = $('emp-cat').value;
      var empId = editId || idgen.nextEmpId(hr.employees, cat);
      var prev = editId ? hr.employees.find(function (x) { return x.empId === editId; }) : null;
      var hold = getHoldMap()[empId] || 0;
      if ($('emp-status').value === 'EXITED' && hold > 0) {
        if (typeof root.confirm === 'function' && !root.confirm('HOLD_EXIT: ' + empId + ' still holds ' + hold + ' unreturned Store tool(s). Mark EXITED anyway?')) return;
      }
      var rec = schema.createEmployee({
        empId: empId, category: cat, name: $('emp-name').value, status: $('emp-status').value,
        role: $('emp-role').value, dept: $('emp-dept').value, site: $('emp-site').value,
        phone: $('emp-phone').value, bloodGroup: $('emp-blood').value, joinDate: $('emp-doj').value,
        contractorName: $('emp-contractor').value, workOrder: $('emp-wo').value,
        compensation: Object.assign({}, prev ? prev.compensation : {}, {
          basic: $('emp-basic').value, da: $('emp-da').value, hra: $('emp-hra').value, allowance: $('emp-allow').value,
          dailyRate: $('emp-daily-rate').value, bata: $('emp-bata').value, contractRate: $('emp-contract-rate').value,
          advance: $('emp-adv').value, tds: $('emp-tds').value
        }),
        kyc: Object.assign({}, prev ? prev.kyc : {}, { bankName: $('emp-bank-name').value, bankAcc: $('emp-bank-acc').value, ifsc: $('emp-ifsc').value }),
        compliance: Object.assign({}, prev ? prev.compliance : {}, { certDue: $('emp-cert-due').value, idExpiry: $('emp-id-exp').value }),
        docs: prev ? prev.docs : {}, photoUrl: prev ? prev.photoUrl : '', siteHistory: prev ? prev.siteHistory : []
      });
      if (prev) hr.employees[hr.employees.indexOf(prev)] = rec;
      else hr.employees.push(rec);
      saveHR(hr);
      $('modal-emp').classList.add('hidden');
      toast(prev ? ('Updated ' + empId) : ('Added ' + empId));
      renderActive();
    });

    // Directory delegated actions
    $('dir-tbody').addEventListener('click', function (e) {
      var ed = e.target.closest('[data-emp-edit]'); if (ed) { openEmpModal(ed.getAttribute('data-emp-edit')); return; }
      var dc = e.target.closest('[data-emp-docs]'); if (dc) { openDocsModal(dc.getAttribute('data-emp-docs')); return; }
      var ic = e.target.closest('[data-emp-idcard]');
      if (ic) {
        var emp = loadHR().employees.find(function (x) { return x.empId === ic.getAttribute('data-emp-idcard'); });
        if (emp) printIdCards([emp]);
        return;
      }
      var xf = e.target.closest('[data-emp-xfer]');
      if (xf) {
        activeXferEmpId = xf.getAttribute('data-emp-xfer');
        $('xfer-title').textContent = 'Transfer ' + activeXferEmpId;
        $('xfer-date').value = schema.todayISO();
        $('modal-xfer').classList.remove('hidden');
      }
    });
    ['dir-search', 'dir-cat', 'dir-status'].forEach(function (id) { $(id).addEventListener('input', function () { renderDirectory(loadHR()); }); });

    // Site Transfer
    $('btn-xfer-save').addEventListener('click', function () {
      var to = $('xfer-to').value.trim();
      if (!to) { toast('Enter new site.'); return; }
      var hr = loadHR();
      var e = hr.employees.find(function (x) { return x.empId === activeXferEmpId; });
      if (!e) return;
      e.siteHistory = Array.isArray(e.siteHistory) ? e.siteHistory : [];
      e.siteHistory.push({ from: e.site, to: to, date: $('xfer-date').value || schema.todayISO(), note: $('xfer-note').value.trim() });
      e.site = to;
      saveHR(hr);
      $('modal-xfer').classList.add('hidden');
      toast('Transferred ' + e.empId + ' to ' + to);
      renderActive();
    });

    // 6-slot Docs modal handlers
    $('docs-slots-grid').addEventListener('change', function (e) {
      var inp = e.target.closest('[data-doc-slot]');
      if (!inp || !inp.files || !inp.files[0]) return;
      var slot = inp.getAttribute('data-doc-slot');
      var file = inp.files[0];
      if (['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].indexOf(file.type) === -1) {
        toast('Only JPEG, PNG, WebP, or PDF allowed.'); return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        draftDocs[slot] = String(reader.result);
        var b = $('dstat-' + slot);
        if (b) { b.textContent = 'Attached'; b.className = 'badge b-ok'; }
      };
      reader.readAsDataURL(file);
    });
    $('btn-docs-save').addEventListener('click', function () {
      var hr = loadHR();
      var e = hr.employees.find(function (x) { return x.empId === activeDocsEmpId; });
      if (!e) return;
      e.compliance = e.compliance || {};
      e.compliance.policeStatus = $('doc-pol-status').value;
      e.compliance.policeRef = $('doc-pol-ref').value.trim();
      e.compliance.policeExpiry = $('doc-pol-exp').value;
      e.compliance.medicalStatus = $('doc-med-status').value;
      e.compliance.medicalClinic = $('doc-med-clinic').value.trim();
      e.compliance.medicalExpiry = $('doc-med-exp').value;
      e.docs = Object.assign({}, e.docs || {}, draftDocs);
      e.updatedAt = schema.nowISO();
      saveHR(hr);
      $('modal-docs').classList.add('hidden');
      toast('Saved compliance & 6-slot docs for ' + e.empId);
      renderActive();
    });
    $('btn-docs-sync').addEventListener('click', async function () {
      var appCfg = storage.get(cfg.STORAGE_KEYS.config, {}) || {};
      var hrEp = (appCfg.endpoints && appCfg.endpoints.hr) || '';
      if (!hrEp) { toast('Set HR DB Web App URL in Admin first.'); return; }
      var hr = loadHR();
      var e = hr.employees.find(function (x) { return x.empId === activeDocsEmpId; });
      if (!e) return;
      var res = await sync.postJSON(hrEp, { action: 'upload_employee_docs', empId: e.empId, name: e.name, category: e.category, docs: draftDocs }, { target: 'hr' });
      if (res && res.ok) {
        e.driveFolderUrl = res.driveFolderUrl || '';
        e.driveFileUrls = res.driveFileUrls || {};
        saveHR(hr);
        toast('Synced docs to HR Drive Vault!');
      } else toast((res && res.error) || 'Doc sync failed.');
    });

    // Registrations
    $('share-lang').addEventListener('change', renderShareUrl);
    $('btn-copy-reg-url').addEventListener('click', function () {
      if (navigator.clipboard) navigator.clipboard.writeText($('share-url').value).catch(function () {});
      toast('Registration link copied!');
    });
    $('reg-inbox-body').addEventListener('click', function (e) {
      var b = e.target.closest('[data-rev-id]');
      if (b) openRegReview(b.getAttribute('data-rev-id'));
    });

    // Attendance
    $('att-date').addEventListener('change', function () { renderAttendance(loadHR()); });
    $('att-cat').addEventListener('change', function () { renderAttendance(loadHR()); });
    $('att-tbody').addEventListener('change', function (e) {
      var hr = loadHR();
      var dt = $('att-date').value || schema.todayISO();
      var stSel = e.target.closest('[data-att-st]');
      var otInp = e.target.closest('[data-att-ot]');
      var eid = stSel ? stSel.getAttribute('data-att-st') : (otInp ? otInp.getAttribute('data-att-ot') : '');
      if (!eid) return;
      var key = dt + '|' + eid;
      hr.attendance[key] = hr.attendance[key] || { status: '', ot: 0 };
      if (stSel) hr.attendance[key].status = stSel.value;
      if (otInp) hr.attendance[key].ot = Math.max(0, Number(otInp.value) || 0);
      saveHR(hr);
    });
    $('btn-att-all-p').addEventListener('click', function () {
      var hr = loadHR();
      var dt = $('att-date').value || schema.todayISO();
      var fc = $('att-cat').value;
      hr.employees.filter(function (e) { return e.status === 'ACTIVE' && (fc === 'ALL' || e.category === fc); }).forEach(function (e) {
        hr.attendance[dt + '|' + e.empId] = { status: 'P', ot: (hr.attendance[dt + '|' + e.empId] || {}).ot || 0 };
      });
      saveHR(hr);
      renderAttendance(hr);
      toast('Marked all present for ' + dt);
    });

    // Payroll & Contract inline edits
    $('pay-month').addEventListener('change', function () { var hr = loadHR(); hr.payMonth = $('pay-month').value; saveHR(hr); renderPayroll(hr); });
    $('chk-epf-cap').addEventListener('change', function () { var hr = loadHR(); hr.epfCap15k = $('chk-epf-cap').checked; saveHR(hr); renderPayroll(hr); });
    $('btn-toggle-pay-lock').addEventListener('click', async function () {
      var hr = loadHR();
      var locked = !!hr.lockedMonths[hr.payMonth];
      var pin = root.prompt('Enter your 6-digit PIN to ' + (locked ? 'UNLOCK' : 'LOCK & APPROVE') + ' ' + hr.payMonth + ':');
      if (!pin) return;
      if (!schema.isValidPin6(pin)) { toast('PIN must be strictly 6 digits.'); return; }
      var appCfg = storage.get(cfg.STORAGE_KEYS.config, {}) || {};
      var admEp = (appCfg.endpoints && appCfg.endpoints.admin) || '';
      var okPin = false;
      var errTxt = 'Invalid 6-digit PIN.';
      if (admEp && navigator.onLine && session.authMode === 'server') {
        var srv = await sync.postJSON(admEp, { action: 'login', username: session.username, pin6: pin }, { target: 'admin' });
        if (srv && srv.ok) {
          okPin = true;
          if (srv.serverToken) { session.serverToken = srv.serverToken; storage.set(cfg.STORAGE_KEYS.session, session); }
        } else if (srv && !srv.offline && !srv.unconfigured) {
          errTxt = srv.error || errTxt;
        }
      }
      if (!okPin && !(admEp && navigator.onLine && session.authMode === 'server')) {
        var admLocal = storage.get(cfg.STORAGE_KEYS.admin, {}) || {};
        var hasLocal = Array.isArray(admLocal.users) && admLocal.users.some(function (u) { return u && u.username === session.username; });
        if (!hasLocal && session.authMode === 'server') {
          toast('Online connection required to verify 6-digit PIN on this device.');
          return;
        }
        var verify = await auth.verifyLocalLogin(session.username, pin);
        okPin = !!verify.ok;
        if (!okPin) errTxt = verify.error || errTxt;
      }
      if (!okPin) { toast(errTxt); return; }
      hr.lockedMonths[hr.payMonth] = !locked;
      saveHR(hr);
      renderPayroll(hr);
      toast(hr.lockedMonths[hr.payMonth] ? ('Payroll ' + hr.payMonth + ' LOCKED & persisted.') : ('Payroll ' + hr.payMonth + ' unlocked.'));
    });

    $('tab-payroll').addEventListener('click', function (e) {
      var slip = e.target.closest('[data-slip-id]');
      if (slip) { printSlip(slip.getAttribute('data-slip-id')); return; }
      var dadv = e.target.closest('[data-dadv-id]');
      if (dadv) {
        activeDadvEmpId = dadv.getAttribute('data-dadv-id');
        var hr = loadHR();
        var emp = hr.employees.find(function (x) { return x.empId === activeDadvEmpId; });
        if (!emp) return;
        var map = (emp.compensation && emp.compensation.dailyAdvances) || {};
        $('dadv-title').textContent = 'D1–D31 Cash Advances — ' + emp.name;
        $('dadv-grid').innerHTML = Array.from({ length: 31 }, function (_, i) {
          var d = i + 1;
          return '<div class="fg"><label>D' + d + '</label><input type="number" min="0" data-dadv-day="' + d + '" value="' + (Number(map[d]) || '') + '" /></div>';
        }).join('');
        $('dadv-total').textContent = '₹' + schema.sumDailyAdvances(map).toLocaleString('en-IN');
        $('modal-dadv').classList.remove('hidden');
      }
    });
    $('dadv-grid').addEventListener('input', function () {
      var sum = 0;
      document.querySelectorAll('[data-dadv-day]').forEach(function (inp) { sum += Math.max(0, Number(inp.value) || 0); });
      $('dadv-total').textContent = '₹' + sum.toLocaleString('en-IN');
    });
    $('btn-dadv-save').addEventListener('click', function () {
      var hr = loadHR();
      var emp = hr.employees.find(function (x) { return x.empId === activeDadvEmpId; });
      if (!emp) return;
      var map = {};
      document.querySelectorAll('[data-dadv-day]').forEach(function (inp) {
        var v = Math.max(0, Number(inp.value) || 0);
        if (v > 0) map[inp.getAttribute('data-dadv-day')] = v;
      });
      emp.compensation = emp.compensation || {};
      emp.compensation.dailyAdvances = map;
      saveHR(hr);
      $('modal-dadv').classList.add('hidden');
      renderPayroll(hr);
      toast('Saved D1–D31 advances.');
    });

    $('tab-payroll').addEventListener('change', function (e) {
      var hr = loadHR();
      var paid = e.target.closest('[data-paid-id]');
      if (paid) {
        var emp = hr.employees.find(function (x) { return x.empId === paid.getAttribute('data-paid-id'); });
        if (emp) {
          emp.compensation.paidAmounts = emp.compensation.paidAmounts || {};
          emp.compensation.paidAmounts[hr.payMonth] = Math.max(0, Number(paid.value) || 0);
          saveHR(hr);
          renderPayroll(hr);
        }
        return;
      }
      var con = e.target.closest('[data-con-id]');
      if (con) {
        var emp2 = hr.employees.find(function (x) { return x.empId === con.getAttribute('data-con-id'); });
        if (emp2) {
          emp2.compensation[con.getAttribute('data-con-field')] = Math.max(0, Number(con.value) || 0);
          saveHR(hr);
          renderPayroll(hr);
        }
      }
    });

    // Leaves
    $('form-leave').addEventListener('submit', function (e) {
      e.preventDefault();
      var hr = loadHR();
      hr.leaves.push({
        leaveId: 'LV-' + Date.now(),
        empId: $('lv-emp').value,
        from: $('lv-from').value,
        to: $('lv-to').value,
        type: $('lv-type').value,
        reason: $('lv-reason').value.trim(),
        status: 'Pending'
      });
      saveHR(hr);
      e.target.reset();
      renderLeaves(hr);
      toast('Leave request logged.');
    });
    $('lv-tbody').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-lv-act]');
      if (!btn) return;
      var hr = loadHR();
      var lv = hr.leaves.find(function (x) { return x.leaveId === btn.getAttribute('data-lv-id'); });
      if (lv) { lv.status = btn.getAttribute('data-lv-act'); saveHR(hr); renderLeaves(hr); }
    });

    // Bridge, Export & Sync
    $('btn-pub-gate').addEventListener('click', async function () {
      var hr = loadHR();
      var clean = hr.employees.map(schema.projectEmployeeForGate).filter(Boolean);
      var br = storage.get(cfg.STORAGE_KEYS.bridge, storage.defaults.bridge());
      br.hr_to_gate = clean;
      br.updatedAt = schema.nowISO();
      storage.set(cfg.STORAGE_KEYS.bridge, br);
      toast('Published ' + clean.length + ' sanitized passes → Gate (zero salary/KYC).');
      var appCfg = storage.get(cfg.STORAGE_KEYS.config, {}) || {};
      if (appCfg.endpoints && appCfg.endpoints.admin && session.serverToken) {
        var btn = $('btn-pub-gate'); btn.disabled = true;
        try {
          await sync.postJSON(appCfg.endpoints.admin, { action: 'pushBridge', channel: 'hr_to_gate', replace: true, items: clean }, { target: 'admin', queueIfOffline: true });
        } finally { btn.disabled = false; }
      }
    });
    $('btn-print-all-ids').addEventListener('click', function () {
      printIdCards(loadHR().employees.filter(function (e) { return e.status === 'ACTIVE'; }));
    });
    $('btn-hr-export-csv').addEventListener('click', function () {
      var hr = loadHR();
      csv.downloadCSV('BALSONS_v2027_HR_Directory_' + schema.todayISO() + '.csv',
        ['Emp ID', 'Category', 'Name', 'Role', 'Dept', 'Site', 'Contractor', 'WO', 'Status'],
        hr.employees.map(function (e) { return [e.empId, e.category, e.name, e.role, e.dept, e.site, e.contractorName, e.workOrder, e.status]; }));
    });
    $('btn-neft-csv').addEventListener('click', function () {
      var hr = loadHR();
      var rows = hr.employees.filter(function (e) { return e.status === 'ACTIVE'; }).map(function (e) {
        var dt = countDaysForMonth(hr, e.empId, hr.payMonth);
        var net = e.category === 'Monthly Basis' ? schema.calcMonthlyPayroll(e, hr.epfCap15k !== false).net
          : (e.category === 'Daily Wages Basis' ? schema.calcDailyPayroll(e, dt.days, hr.payMonth).net
          : schema.calcContractBilling(e, dt.days, hr.payMonth).net);
        return [e.name, e.empId, e.category, (e.kyc || {}).bankName || '', (e.kyc || {}).bankAcc || '', (e.kyc || {}).ifsc || '', net, hr.payMonth];
      });
      csv.downloadCSV('BALSONS_v2027_NEFT_' + hr.payMonth + '.csv',
        ['Beneficiary', 'Emp ID', 'Category', 'Bank', 'Account', 'IFSC', 'Net INR', 'Month'], rows);
    });
    $('btn-hr-backup').addEventListener('click', function () {
      var blob = new Blob([JSON.stringify(loadHR(), null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a'); a.href = url; a.download = 'BALSONS_v2027_HR_Backup_' + schema.todayISO() + '.json';
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    });
    $('btn-sync-hr').addEventListener('click', async function () {
      var appCfg = storage.get(cfg.STORAGE_KEYS.config, {}) || {};
      var hrEp = (appCfg.endpoints && appCfg.endpoints.hr) || '';
      if (!hrEp) { toast('Set HR DB Web App URL in Admin first.'); return; }
      var btn = $('btn-sync-hr'); btn.disabled = true;
      try {
        var res = await sync.postJSON(hrEp, { action: 'syncAll', data: loadHR() }, { target: 'hr', queueIfOffline: true });
        if (res && res.ok) toast('HR synced to Google Sheets!');
        else if (res && res.queued) toast('Offline — queued HR sync.');
        else toast((res && res.error) || 'HR sync failed.');
      } finally { btn.disabled = false; }
    });
    $('btn-pull-regs').addEventListener('click', async function () {
      var appCfg = storage.get(cfg.STORAGE_KEYS.config, {}) || {};
      var hrEp = (appCfg.endpoints && appCfg.endpoints.hr) || '';
      if (!hrEp) { toast('Set HR DB Web App URL in Admin first.'); return; }
      var btn = $('btn-pull-regs'); btn.disabled = true;
      try {
        var res = await sync.getJSON(hrEp, { action: 'getAll' }, { target: 'hr' });
        if (res && res.ok && Array.isArray(res.registrations)) {
          var hr = loadHR();
          var seen = {};
          hr.registrations.forEach(function (x) { seen[x.regId] = true; });
          var added = 0;
          res.registrations.forEach(function (x) { if (!seen[x.regId]) { hr.registrations.push(x); added++; } });
          saveHR(hr);
          renderRegistrations(hr);
          toast('Pulled ' + added + ' new registration(s).');
        } else toast((res && res.error) || 'Pull failed.');
      } finally { btn.disabled = false; }
    });

    startIdleWatcher();
    renderActive();
  });
})(window);
