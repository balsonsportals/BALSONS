/* BALSONS Enterprise Command Portal v2027 — 360° Unified Dossier (Phase 3)
 * Reads strictly from canonical balsons_v27_* stores (zero stale demo DBs).
 * Fixes v3.0 search focus loss by updating <tbody> in place instead of rebuilding the input DOM.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('../core/config.js'),
      require('../core/schema.js'),
      require('../core/storage.js'),
      require('../core/csv.js')
    );
  } else {
    root.BHLS = root.BHLS || {};
    root.BHLS.dossier = factory(root.BHLS.config, root.BHLS.schema, root.BHLS.storage, root.BHLS.csv);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (cfg, schema, storage, csv) {
  'use strict';

  var state = { filterType: 'all', filterStatus: 'all', query: '', records: [], bound: false, debounceId: null };

  function buildRecords(customStore) {
    var st = customStore || storage;
    var hr = st.get(cfg.STORAGE_KEYS.hr, st.defaults.hr());
    var gate = st.get(cfg.STORAGE_KEYS.gate, st.defaults.gate());
    var storeDB = st.get(cfg.STORAGE_KEYS.store, st.defaults.store());
    var bridge = st.get(cfg.STORAGE_KEYS.bridge, st.defaults.bridge());
    var appCfg = st.get(cfg.STORAGE_KEYS.config, {}) || {};
    var vaultsCfg = appCfg.vaults || cfg.VAULT_SCHEMA;
    var today = schema.todayISO();

    var recs = [];

    // Compute live Store -> HR exit-clearance holds directly from canonical loans
    var liveHolds = schema.computeExitClearanceHolds(storeDB.loans || []);
    var holdMap = {};
    liveHolds.forEach(function (h) { holdMap[h.empId] = h.openToolsCount; });
    (bridge.store_to_hr || []).forEach(function (h) {
      if (h && h.empId && holdMap[String(h.empId).toUpperCase()] == null) {
        holdMap[String(h.empId).toUpperCase()] = Number(h.openToolsCount || 0);
      }
    });

    var hrGateMap = {};
    (bridge.hr_to_gate || []).forEach(function (x) {
      if (x && x.empId) hrGateMap[String(x.empId).toUpperCase()] = x;
    });

    // 1. Employees
    (hr.employees || []).forEach(function (raw) {
      if (!raw || !raw.empId) return;
      var e = schema.createEmployee(raw);
      var c = e.compliance || {};
      var openTools = holdMap[e.empId] || 0;
      var alerts = [];
      var dMed = schema.daysUntil(c.medicalExpiry, today);
      var dPol = schema.daysUntil(c.policeExpiry, today);
      var dCert = schema.daysUntil(c.certDue, today);
      var dId = schema.daysUntil(c.idExpiry, today);
      if (openTools > 0) alerts.push(openTools + ' unreturned tool(s)');
      if (e.status === 'EXITED') alerts.push('Gate pass blocked');
      if (dMed !== null && dMed <= 30) alerts.push('Medical ' + (dMed < 0 ? 'EXPIRED' : 'due ' + dMed + 'd'));
      if (dPol !== null && dPol <= 30) alerts.push('Police ' + (dPol < 0 ? 'EXPIRED' : 'due ' + dPol + 'd'));
      if (dCert !== null && dCert <= 30) alerts.push('Safety Cert ' + (dCert < 0 ? 'EXPIRED' : 'due ' + dCert + 'd'));
      if (dId !== null && dId <= 30) alerts.push('ID Pass ' + (dId < 0 ? 'EXPIRED' : 'due ' + dId + 'd'));

      var hasExpired = (dMed !== null && dMed < 0) || (dPol !== null && dPol < 0) || (dCert !== null && dCert < 0) || (dId !== null && dId < 0);
      var sev = (openTools > 0 || hasExpired) ? 'action' : (e.status !== 'ACTIVE' || alerts.length > 0 ? 'warn' : 'ok');

      recs.push({
        uid: 'emp:' + e.empId,
        type: 'employee',
        typeLabel: 'Employee',
        id: e.empId,
        title: e.name || 'Unnamed Employee',
        sub: e.category + (e.dept ? ' · ' + e.dept : '') + (e.role ? ' · ' + e.role : ''),
        statusText: openTools > 0 ? 'HOLD EXIT' : e.status,
        severity: sev,
        alerts: alerts,
        isExpiring: alerts.some(function (a) { return /EXPIRED|due /.test(a); }),
        portalUrl: './hr.html',
        portalLabel: 'Open HR Portal',
        vaultUrl: schema.sanitizeUrl(vaultsCfg.hr && vaultsCfg.hr.url),
        vaultLabel: 'HR Vault',
        kpis: [
          { lbl: 'Category', val: e.category },
          { lbl: 'Gate Pass', val: hrGateMap[e.empId] ? hrGateMap[e.empId].status : e.status },
          { lbl: 'Tool Holds', val: openTools > 0 ? (openTools + ' UNRETURNED') : 'CLEARED (0)' },
          { lbl: 'Site', val: e.site || 'JTRWF Project' }
        ],
        sections: [
          {
            title: 'Employee Core Profile',
            kv: {
              'Employee ID': e.empId,
              'Full Name': e.name || '-',
              'Category': e.category,
              'Department': e.dept || '-',
              'Role / Trade': e.role || '-',
              'Contractor / WO': e.contractorName ? (e.contractorName + (e.workOrder ? ' (' + e.workOrder + ')' : '')) : '-',
              'Date of Joining': e.joinDate || '-',
              'Status': e.status
            }
          },
          {
            title: 'Clearance & Compliance',
            kv: {
              'Store Tool Holds': openTools > 0 ? (openTools + ' active loan(s) — HOLD EXIT') : '0 active loans (Cleared)',
              'Medical Status / Expiry': c.medicalStatus + (c.medicalExpiry ? ' · ' + c.medicalExpiry : ''),
              'Police Status / Expiry': c.policeStatus + (c.policeExpiry ? ' · ' + c.policeExpiry : ''),
              'Safety Cert Due': c.certDue || '-',
              'ID / Gate Pass Expiry': c.idExpiry || '-'
            }
          }
        ],
        searchText: [e.empId, e.name, e.category, e.dept, e.role, e.contractorName, e.workOrder, e.status, alerts.join(' ')].join(' ').toLowerCase()
      });
    });

    // 2. Store Tools & SKUs
    (storeDB.tools || []).forEach(function (raw) {
      if (!raw || !raw.toolCode) return;
      var t = schema.createTool(raw);
      var av = schema.availQty(t);
      var tpiState = schema.getTpiState(t, today);
      var activeLoans = (storeDB.loans || []).filter(function (l) {
        return l && String(l.toolCode || '').toUpperCase() === t.toolCode && String(l.status || '').toUpperCase() !== 'RETURNED';
      });
      var linkedPasses = (bridge.store_to_gate || []).filter(function (p) {
        return p && String(p.toolCode || '').toUpperCase() === t.toolCode;
      });
      var alerts = [];
      if (av === 0) alerts.push('Out of stock');
      else if (av === null) alerts.push('Qty TBD');
      if (tpiState === 'expired') alerts.push('TPI/Cal EXPIRED');
      else if (tpiState === 'soon') alerts.push('TPI/Cal due <=30d');
      if (linkedPasses.some(function (p) { return p.status === 'PENDING_GATE'; })) alerts.push('Pending Gate Pass');

      var sev = (av === 0 || tpiState === 'expired') ? 'action' : (alerts.length > 0 ? 'warn' : 'ok');

      recs.push({
        uid: 'tool:' + t.toolCode,
        type: 'tool',
        typeLabel: 'Tool / SKU',
        id: t.toolCode,
        title: t.name || t.toolCode,
        sub: t.category + ' · Avail: ' + (av === null ? 'TBD' : av) + ' ' + t.uom,
        statusText: av === 0 ? 'OUT OF STOCK' : (tpiState === 'expired' ? 'CERT EXPIRED' : (av === null ? 'QTY TBD' : 'IN STOCK')),
        severity: sev,
        alerts: alerts,
        isExpiring: tpiState === 'expired' || tpiState === 'soon',
        portalUrl: './store.html',
        portalLabel: 'Open Store Portal',
        vaultUrl: schema.sanitizeUrl(vaultsCfg.store && vaultsCfg.store.url),
        vaultLabel: 'Store Vault',
        kpis: [
          { lbl: 'Available / Total', val: (av === null ? 'TBD' : av) + ' / ' + (t.qty === null ? 'TBD' : t.qty) },
          { lbl: 'Active Loans', val: String(activeLoans.length) },
          { lbl: 'TPI / Cal State', val: tpiState.toUpperCase() },
          { lbl: 'L1 Rate (INR)', val: t.rfq.l1 > 0 ? ('₹' + t.rfq.l1.toLocaleString('en-IN')) : '-' }
        ],
        sections: [
          {
            title: 'Inventory & Specification',
            kv: {
              'Tool Code': t.toolCode,
              'Name': t.name,
              'Category': t.category,
              'Spec': t.spec || '-',
              'Location / Bin': t.bin || '-',
              'Buy / Rent': t.buyRent,
              'TPI Expiry': t.tpiExpiry || '-',
              'Calibration Expiry': t.calExpiry || '-'
            }
          },
          {
            title: 'Custody Loans & Gate Passes',
            kv: {
              'Active Loan Holders': activeLoans.map(function (l) { return (l.empId || l.holderName || 'Holder') + ' (x' + l.qty + ')'; }).join(', ') || 'None',
              'Pending Gate Passes': linkedPasses.filter(function (p) { return p.status === 'PENDING_GATE'; }).map(function (p) { return p.passId; }).join(', ') || 'None'
            }
          }
        ],
        searchText: [t.toolCode, t.name, t.category, t.spec, t.bin, alerts.join(' ')].join(' ').toLowerCase()
      });
    });

    // 3. Gate Challans
    (gate.challans || []).forEach(function (raw) {
      if (!raw || !raw.challanNo) return;
      var ch = schema.createChallan(raw);
      var closed = ch.status === 'CLOSED';
      var dDue = (!closed && ch.type === 'Returnable') ? schema.daysUntil(ch.dueDate, today) : null;
      var alerts = [];
      if (!closed && dDue !== null && dDue < 0) alerts.push('Overdue ' + Math.abs(dDue) + 'd');
      else if (!closed && dDue !== null && dDue <= 7) alerts.push('Due in ' + dDue + 'd');
      if (!closed && ch.type === 'Returnable') alerts.push('Open Returnable');

      recs.push({
        uid: 'chl:' + ch.challanNo,
        type: 'challan',
        typeLabel: 'Challan v4',
        id: ch.challanNo,
        title: ch.party || 'Challan Party',
        sub: 'Vehicle: ' + (ch.vehicleNo || '-') + ' · ' + ch.type + ' · ' + ch.date,
        statusText: (!closed && dDue !== null && dDue < 0) ? 'OVERDUE' : ch.status,
        severity: (!closed && dDue !== null && dDue < 0) ? 'action' : (!closed ? 'warn' : 'ok'),
        alerts: alerts,
        isExpiring: !closed && dDue !== null && dDue <= 30,
        portalUrl: './gate.html',
        portalLabel: 'Open Main Gate',
        vaultUrl: schema.sanitizeUrl(vaultsCfg.gate && vaultsCfg.gate.url),
        vaultLabel: 'Gate Vault',
        kpis: [
          { lbl: 'Status', val: ch.status },
          { lbl: 'Type', val: ch.type },
          { lbl: 'Vehicle No', val: ch.vehicleNo || '-' },
          { lbl: 'Due Date', val: ch.dueDate || '-' }
        ],
        sections: [
          {
            title: 'Challan v4 Summary',
            kv: {
              'Challan No': ch.challanNo,
              'Party': ch.party,
              'Date': ch.date,
              'Expected Return': ch.dueDate || '-',
              'Vehicle': ch.vehicleNo || '-',
              'Line Items': ch.items.length + ' row(s)',
              'Remarks': ch.note || '-'
            }
          }
        ],
        searchText: [ch.challanNo, ch.party, ch.vehicleNo, ch.type, ch.status, alerts.join(' ')].join(' ').toLowerCase()
      });
    });

    // 4. All 4 Drive Vault Blueprints (shows URL if configured via setupFreshEnvironment)
    ['hr', 'gate', 'store', 'admin'].forEach(function (rk) {
      var def = cfg.VAULT_SCHEMA[rk];
      var live = vaultsCfg[rk] || {};
      var url = schema.sanitizeUrl(live.url);
      recs.push({
        uid: 'vault:' + rk,
        type: 'vault',
        typeLabel: 'Drive Vault',
        id: 'VLT-' + rk.toUpperCase(),
        title: def.label,
        sub: def.subfolders.length + ' isolated subfolders · ' + (url ? 'Linked' : 'Pending setupFreshEnvironment()'),
        statusText: url ? 'LINKED' : 'UNLINKED',
        severity: 'ok',
        alerts: [],
        isExpiring: false,
        portalUrl: url || '#p-admin-users',
        portalLabel: url ? 'Open Drive Folder' : 'Configure in Security',
        vaultUrl: url,
        vaultLabel: 'Open Folder',
        kpis: [
          { lbl: 'Scope', val: rk.toUpperCase() + ' + ADMIN' },
          { lbl: 'Subfolders', val: String(def.subfolders.length) },
          { lbl: 'Status', val: url ? 'LIVE' : 'NOT CREATED' },
          { lbl: 'Account', val: 'balsonsportals' }
        ],
        sections: [
          {
            title: 'Vault Structure',
            kv: {
              'Folder ID': live.folderId || 'Not configured yet',
              'Subfolders': def.subfolders.join(' · '),
              'Live URL': url || 'Run setupFreshEnvironment() in Admin Apps Script'
            }
          }
        ],
        searchText: ['vault', 'drive', rk, def.label, def.subfolders.join(' ')].join(' ').toLowerCase()
      });
    });

    state.records = recs;
    return recs;
  }

  function filterRecords(records, opts) {
    opts = opts || {};
    var fType = opts.filterType || state.filterType;
    var fStatus = opts.filterStatus || state.filterStatus;
    var q = String(opts.query != null ? opts.query : state.query).trim().toLowerCase();
    return (records || state.records).filter(function (r) {
      if (fType === 'alerts') {
        if (r.severity === 'ok' && !r.isExpiring) return false;
      } else if (fType !== 'all' && r.type !== fType) {
        return false;
      }
      if (fStatus === 'action' && r.severity !== 'action') return false;
      if (fStatus === 'warn' && r.severity === 'ok') return false;
      if (fStatus === 'ok' && r.severity !== 'ok') return false;
      if (q && r.searchText.indexOf(q) === -1) return false;
      return true;
    });
  }

  function badgeCls(sev) { return sev === 'action' ? 'b-bad' : (sev === 'warn' ? 'b-warn' : 'b-ok'); }
  function typeCls(t) { return t === 'employee' ? 'b-teal' : (t === 'tool' ? 'b-info' : (t === 'challan' ? 'b-warn' : 'b-gray')); }

  function renderChips() {
    var box = document.getElementById('dos-chips');
    if (!box) return;
    var all = state.records;
    var cnt = {
      all: all.length,
      employee: all.filter(function (x) { return x.type === 'employee'; }).length,
      tool: all.filter(function (x) { return x.type === 'tool'; }).length,
      challan: all.filter(function (x) { return x.type === 'challan'; }).length,
      vault: all.filter(function (x) { return x.type === 'vault'; }).length,
      alerts: all.filter(function (x) { return x.severity !== 'ok' || x.isExpiring; }).length
    };
    box.innerHTML = [
      ['all', 'All'], ['employee', 'Employees'], ['tool', 'Tools / SKUs'],
      ['challan', 'Challans'], ['vault', 'Drive Vaults'], ['alerts', 'Alerts / Expiring']
    ].map(function (c) {
      return '<button type="button" class="btn btn-sm ' + (state.filterType === c[0] ? 'btn-dark' : '') + '" data-dos-chip="' + c[0] + '">' +
        schema.esc(c[1]) + ' <span class="mono">(' + cnt[c[0]] + ')</span></button>';
    }).join('');
  }

  function renderRows() {
    var tbody = document.getElementById('dos-tbody');
    if (!tbody) return;
    var rows = filterRecords(state.records);
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:24px;color:var(--text-muted);">No matching records yet. Open HR, Gate, or Store portals or clear your filter.</td></tr>';
      return;
    }
    tbody.innerHTML = rows.map(function (r) {
      var flags = r.alerts.length
        ? r.alerts.slice(0, 2).map(function (a) { return '<span class="badge b-warn">' + schema.esc(a) + '</span>'; }).join(' ')
        : '<span style="color:var(--text-subtle);">—</span>';
      return '<tr data-dos-uid="' + schema.esc(r.uid) + '" style="cursor:pointer;">' +
        '<td><span class="badge ' + typeCls(r.type) + '">' + schema.esc(r.typeLabel) + '</span></td>' +
        '<td class="mono" style="font-weight:700;">' + schema.esc(r.id) + '</td>' +
        '<td><div style="font-weight:700;color:var(--bhls-teal);">' + schema.esc(r.title) + '</div><div style="font-size:11px;color:var(--text-muted);">' + schema.esc(r.sub) + '</div></td>' +
        '<td><span class="badge ' + badgeCls(r.severity) + '">' + schema.esc(r.statusText) + '</span></td>' +
        '<td>' + flags + '</td>' +
        '<td><button type="button" class="btn btn-sm" data-dos-open="' + schema.esc(r.uid) + '">360°</button></td>' +
      '</tr>';
    }).join('');
  }

  function openDrawer(uid) {
    var r = state.records.find(function (x) { return x.uid === uid; });
    if (!r) return;
    var bg = document.getElementById('dos-drawer-bg');
    if (!bg) return;
    var kpis = r.kpis.map(function (k) {
      return '<div class="kpi"><div class="lbl">' + schema.esc(k.lbl) + '</div><div class="val" style="font-size:16px;">' + schema.esc(k.val) + '</div></div>';
    }).join('');
    var secs = r.sections.map(function (sec) {
      var kvRows = Object.keys(sec.kv).map(function (k) {
        var v = String(sec.kv[k]);
        var disp = /^https:\/\//i.test(v) ? '<a href="' + schema.esc(v) + '" target="_blank" rel="noopener noreferrer">Open Link</a>' : schema.esc(v);
        return '<tr><th style="width:40%;">' + schema.esc(k) + '</th><td>' + disp + '</td></tr>';
      }).join('');
      return '<div class="card"><h3>' + schema.esc(sec.title) + '</h3><div class="tbl-wrap"><table><tbody>' + kvRows + '</tbody></table></div></div>';
    }).join('');
    var alertBox = r.alerts.length
      ? '<div class="callout bad"><strong>Active Alerts:</strong> ' + r.alerts.map(function (a) { return schema.esc(a); }).join(' · ') + '</div>'
      : '';
    var vaultBtn = r.vaultUrl
      ? '<a class="btn" href="' + schema.esc(r.vaultUrl) + '" target="_blank" rel="noopener noreferrer">' + schema.esc(r.vaultLabel) + '</a>'
      : '';

    bg.innerHTML =
      '<div class="modal" style="max-width:760px;" role="dialog" aria-modal="true">' +
        '<div class="modal-hd">' +
          '<div><h3>' + schema.esc(r.title) + '</h3><div style="font-size:11px;opacity:.85;">' + schema.esc(r.typeLabel + ' · ' + r.id) + '</div></div>' +
          '<button type="button" class="modal-close no-print" id="dos-dr-close">&times;</button>' +
        '</div>' +
        '<div class="modal-bd">' +
          '<div class="btn-row no-print">' +
            '<a class="btn btn-primary" href="' + schema.esc(r.portalUrl) + '"' + (/^https?:\/\//i.test(r.portalUrl) ? ' target="_blank" rel="noopener noreferrer"' : '') + '>' + schema.esc(r.portalLabel) + '</a>' +
            vaultBtn +
            '<button type="button" class="btn btn-dark" id="dos-dr-print">Print 360° Dossier</button>' +
          '</div>' +
          '<div class="grid-2">' + kpis + '</div>' +
          alertBox + secs +
        '</div>' +
      '</div>';
    bg.classList.remove('hidden');
    document.getElementById('dos-dr-close').addEventListener('click', closeDrawer);
    document.getElementById('dos-dr-print').addEventListener('click', function () {
      document.body.classList.add('dos-printing');
      window.print();
      setTimeout(function () { document.body.classList.remove('dos-printing'); }, 300);
    });
  }

  function closeDrawer() {
    var bg = document.getElementById('dos-drawer-bg');
    if (bg) bg.classList.add('hidden');
  }

  function bindOnce() {
    if (state.bound) return;
    state.bound = true;
    var chips = document.getElementById('dos-chips');
    if (chips) chips.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-dos-chip]');
      if (!btn) return;
      state.filterType = btn.getAttribute('data-dos-chip');
      renderChips();
      renderRows();
    });
    var tbody = document.getElementById('dos-tbody');
    if (tbody) tbody.addEventListener('click', function (e) {
      var tr = e.target.closest('[data-dos-uid]');
      if (tr) openDrawer(tr.getAttribute('data-dos-uid'));
    });
    var inp = document.getElementById('dos-search');
    if (inp) inp.addEventListener('input', function () {
      clearTimeout(state.debounceId);
      state.debounceId = setTimeout(function () {
        state.query = inp.value;
        renderRows();
      }, 90);
    });
    var sel = document.getElementById('dos-status');
    if (sel) sel.addEventListener('change', function () {
      state.filterStatus = sel.value;
      renderRows();
    });
    var ref = document.getElementById('dos-btn-refresh');
    if (ref) ref.addEventListener('click', function () { refresh(); });
    var exp = document.getElementById('dos-btn-csv');
    if (exp) exp.addEventListener('click', function () {
      var rows = filterRecords(state.records).map(function (r) {
        return [r.typeLabel, r.id, r.title, r.sub, r.statusText, r.alerts.join(' | ')];
      });
      csv.downloadCSV('BALSONS_v2027_360_Dossier_' + schema.todayISO() + '.csv', ['Type', 'ID', 'Title', 'Detail', 'Status', 'Alerts'], rows);
    });
    var bg = document.getElementById('dos-drawer-bg');
    if (bg) bg.addEventListener('click', function (e) { if (e.target === bg) closeDrawer(); });
  }

  function refresh(filterType) {
    if (filterType) state.filterType = filterType;
    buildRecords();
    bindOnce();
    renderChips();
    renderRows();
  }

  return {
    buildRecords: buildRecords,
    filterRecords: filterRecords,
    refresh: refresh,
    openDrawer: openDrawer,
    closeDrawer: closeDrawer
  };
}));
