/* BALSONS Enterprise Command Portal v2027 — Main Gate Controller (Phase 5)
 * Guarantees:
 *   - Starts strictly in safe GUARD mode (unless logged in as Admin; ZERO hardcoded 1357!)
 *   - Smart Universal QR routing (Employee -> Pass Check; Challan -> Challan tab; Tool -> Gate Pass Check)
 *   - RFC-4180 CSV export with real newlines (fixes v3.0 escaped-newline bug!)
 *   - Collision-free IDs (max + 1) + Indian FY-aware Challan v4 numbering (April rollover)
 *   - Store -> Gate -> Store returnable tool pass bridge integration
 */
(function (root) {
  'use strict';

  var cfg = root.BHLS.config;
  var schema = root.BHLS.schema;
  var storage = root.BHLS.storage;
  var idgen = root.BHLS.idgen;
  var csv = root.BHLS.csv;
  var qr = root.BHLS.qr;
  var auth = root.BHLS.auth.createAuthService(storage);
  var sync = root.BHLS.sync.createSyncClient({ store: storage });

  var guard = auth.guardPage('gate', root.location.pathname);
  if (!guard.allowed) {
    root.location.replace(guard.redirect);
    return;
  }
  var session = guard.session;
  // Safe default: only Admin session starts in admin edit mode; Gate seat starts in guard mode!
  var editMode = (session.role === 'admin') ? 'admin' : 'guard';
  var activeTab = 'dashboard';
  var pendingInPhoto = '';
  var pendingOutPhoto = '';
  var modalItems = [];
  var html5Qr = null;

  function $(id) { return document.getElementById(id); }

  function toast(msg) {
    var old = $('gt-toast');
    if (old) old.remove();
    var el = document.createElement('div');
    el.id = 'gt-toast';
    el.className = 'toast';
    el.textContent = String(msg);
    document.body.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.remove(); }, 2800);
  }

  function nowTime() {
    return new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  }

  function loadGate() {
    var d = storage.defaults.gate();
    var raw = storage.get(cfg.STORAGE_KEYS.gate, d);
    return {
      inward: Array.isArray(raw.inward) ? raw.inward : [],
      outward: Array.isArray(raw.outward) ? raw.outward : [],
      vehicles: Array.isArray(raw.vehicles) ? raw.vehicles : [],
      visitors: Array.isArray(raw.visitors) ? raw.visitors : [],
      contractors: Array.isArray(raw.contractors) ? raw.contractors : [],
      challans: Array.isArray(raw.challans) ? raw.challans : []
    };
  }

  function saveGate(g) {
    var res = storage.set(cfg.STORAGE_KEYS.gate, g);
    if (!res.ok) toast(res.error || 'Storage full — export backup or sync photos!');
    return res;
  }

  function updateModeUI() {
    var btn = $('btn-mode-toggle');
    btn.textContent = 'Mode: ' + editMode.toUpperCase();
    btn.className = 'btn btn-sm ' + (editMode === 'admin' ? 'btn-dark' : '');
  }

  function requireAdminEdit() {
    if (editMode === 'admin') return true;
    toast('Guard mode active — unlock Admin mode with your 6-digit PIN to delete/edit.');
    return false;
  }

  function switchTab(t) {
    activeTab = t;
    document.querySelectorAll('.gt-tab').forEach(function (s) {
      s.classList.toggle('hidden', s.id !== 'view-' + t);
    });
    document.querySelectorAll('[data-gt-tab]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-gt-tab') === t);
    });
    document.querySelectorAll('.nav-dd.open').forEach(function (d) { d.classList.remove('open'); });
    renderActive();
  }

  function compressPhoto(file, cb) {
    if (!file) { cb(''); return; }
    if (['image/jpeg', 'image/png', 'image/webp'].indexOf(file.type) === -1) {
      toast('Only JPEG, PNG, or WebP photos allowed.');
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var maxW = 640;
        var sc = Math.min(1, maxW / img.width);
        var c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * sc));
        c.height = Math.max(1, Math.round(img.height * sc));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        cb(c.toDataURL('image/jpeg', 0.72));
      };
      img.onerror = function () { toast('Could not decode photo file.'); cb(''); };
      img.src = String(reader.result);
    };
    reader.onerror = function () { toast('Could not read photo file.'); cb(''); };
    reader.readAsDataURL(file);
  }

  function calcUnitTotals(items) {
    var map = {};
    (items || []).forEach(function (it) {
      var q = Number(it.qty);
      if (!it.desc && !(q > 0)) return;
      var u = String(it.unit || 'NOS').toUpperCase();
      map[u] = (map[u] || 0) + (isNaN(q) ? 0 : q);
    });
    var parts = Object.keys(map).map(function (u) {
      var v = map[u];
      return (v % 1 ? v.toFixed(2) : v) + ' ' + u;
    });
    return parts.length ? parts.join(' + ') : '0';
  }

  // ---------- RENDERERS ----------
  function renderDashboard(g) {
    var today = schema.todayISO();
    var openChl = g.challans.filter(function (c) { return c.type !== 'Non-Returnable' && c.status !== 'CLOSED'; });
    var visIn = g.visitors.filter(function (v) { return !v.outTime; }).length;
    var vehIn = g.vehicles.filter(function (v) { return !v.outTime; }).length;
    var br = storage.get(cfg.STORAGE_KEYS.bridge, storage.defaults.bridge());
    var passes = br.store_to_gate || [];
    var pendPasses = passes.filter(function (p) { return p.status === 'PENDING_GATE'; }).length;

    $('kpi-chl-open').textContent = String(openChl.length);
    $('kpi-vis-in').textContent = String(visIn);
    $('kpi-veh-in').textContent = String(vehIn);
    $('kpi-store-pass').textContent = String(pendPasses);

    // Overdue returnable challans + WA Remind
    var overdue = openChl.filter(function (c) { return c.dueDate && c.dueDate < today; });
    $('ov-cnt').textContent = String(overdue.length);
    $('ov-tbody').innerHTML = overdue.length ? overdue.map(function (c) {
      var days = Math.abs(schema.daysUntil(c.dueDate, today) || 0);
      var msg = encodeURIComponent('BALSONS JTRWF Reminder: Returnable Challan ' + c.challanNo + ' (Veh ' + (c.vehicleNo || '-') + ', ' + calcUnitTotals(c.items) + ') overdue by ' + days + 'd. Due: ' + c.dueDate);
      return '<tr><td class="mono"><strong>' + schema.esc(c.challanNo) + '</strong></td>' +
        '<td><span class="badge b-bad">' + days + 'd overdue</span></td>' +
        '<td><a class="btn btn-sm btn-primary" href="https://wa.me/?text=' + msg + '" target="_blank" rel="noopener noreferrer">WA Remind</a></td></tr>';
    }).join('') : '<tr><td colspan="3" style="text-align:center;color:var(--text-muted);padding:12px;">No overdue challans.</td></tr>';

    // Inward TPI alerts <= 30d
    var tpiList = g.inward.filter(function (m) {
      var d = schema.daysUntil(m.tpiDue, today);
      return d !== null && d <= 30;
    });
    $('tpi-cnt').textContent = String(tpiList.length);
    $('tpi-tbody').innerHTML = tpiList.length ? tpiList.map(function (m) {
      var d = schema.daysUntil(m.tpiDue, today);
      return '<tr><td><strong>' + schema.esc(m.desc) + '</strong> <span class="mono">(' + schema.esc(m.ref) + ')</span></td>' +
        '<td class="mono">' + schema.esc(m.tpiDue) + '</td>' +
        '<td><span class="badge ' + (d < 0 ? 'b-bad' : 'b-warn') + '">' + (d < 0 ? 'EXPIRED' : (d + 'd left')) + '</span></td></tr>';
    }).join('') : '<tr><td colspan="3" style="text-align:center;color:var(--text-muted);padding:12px;">No TPI alerts.</td></tr>';

    // Store -> Gate passes
    $('spass-tbody').innerHTML = passes.length ? passes.slice(-10).reverse().map(function (p) {
      var btn = p.status === 'PENDING_GATE'
        ? '<button type="button" class="btn btn-sm btn-primary" data-close-pass="' + schema.esc(p.passId) + '">Mark Returned</button>'
        : '<span class="badge b-ok">CLOSED</span>';
      return '<tr><td class="mono">' + schema.esc(p.passId) + '</td><td>' + schema.esc(p.toolCode + ' ' + (p.toolName || '')) + '</td>' +
        '<td class="mono">' + schema.esc(p.qty) + '</td><td>' + schema.esc(p.issuedTo || '-') + '</td>' +
        '<td>' + schema.esc(p.status) + '</td><td>' + btn + '</td></tr>';
    }).join('') : '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:12px;">No Store tool passes pending.</td></tr>';

    // Recent feed
    var feed = [];
    g.inward.slice(-3).forEach(function (m) { feed.push({ tag: 'IN', cls: 'b-ok', txt: m.ref + ' ' + m.desc + ' (' + m.qty + ' ' + m.unit + ')', t: m.date }); });
    g.outward.slice(-3).forEach(function (m) { feed.push({ tag: 'OUT', cls: 'b-info', txt: m.ref + ' ' + m.desc + ' (' + m.qty + ' ' + m.unit + ')', t: m.date }); });
    g.challans.slice(-3).forEach(function (c) { feed.push({ tag: 'CHL', cls: 'b-warn', txt: c.challanNo + ' — ' + (c.vehicleNo || 'No Veh'), t: c.date }); });
    g.visitors.slice(-2).forEach(function (v) { feed.push({ tag: 'VIS', cls: 'b-gray', txt: v.passNo + ' ' + v.name + ' (' + (v.outTime ? 'Out' : 'In') + ')', t: v.inTime }); });
    g.vehicles.slice(-2).forEach(function (v) { feed.push({ tag: 'VEH', cls: 'b-teal', txt: v.vehNo + ' (' + v.driver + ')', t: v.inTime }); });
    $('recent-tbody').innerHTML = feed.length ? feed.reverse().map(function (f) {
      return '<tr><td><span class="badge ' + f.cls + '">' + f.tag + '</span></td><td>' + schema.esc(f.txt) + '</td><td class="mono">' + schema.esc(f.t) + '</td></tr>';
    }).join('') : '<tr><td colspan="3" style="text-align:center;color:var(--text-muted);padding:12px;">No gate entries logged yet.</td></tr>';
  }

  function renderVisitors(g) {
    $('vis-tbody').innerHTML = g.visitors.length ? g.visitors.slice().reverse().map(function (v) {
      return '<tr><td class="mono">' + schema.esc(v.passNo) + '</td><td><strong>' + schema.esc(v.name) + '</strong><div style="font-size:11px;color:var(--text-muted);">' + schema.esc(v.phone) + '</div></td>' +
        '<td>' + schema.esc(v.company || '-') + '</td><td>' + schema.esc(v.host) + '</td><td>' + schema.esc(v.purpose) + '</td>' +
        '<td class="mono">' + schema.esc(v.inTime + ' / ' + (v.outTime || '—')) + '</td>' +
        '<td><span class="badge ' + (v.outTime ? 'b-gray' : 'b-ok') + '">' + (v.outTime ? 'Exited' : 'Inside') + '</span></td>' +
        '<td class="btn-row"><button type="button" class="btn btn-sm" data-vis-print="' + schema.esc(v.uid) + '">Pass</button>' +
        (!v.outTime ? '<button type="button" class="btn btn-sm btn-danger" data-vis-exit="' + schema.esc(v.uid) + '">Exit</button>' : '') + '</td></tr>';
    }).join('') : '<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:14px;">No visitors yet.</td></tr>';
  }

  function renderContractors(g) {
    $('con-tbody').innerHTML = g.contractors.length ? g.contractors.map(function (c) {
      return '<tr><td class="mono">' + schema.esc(c.id) + '</td><td><strong>' + schema.esc(c.name) + '</strong></td>' +
        '<td>' + schema.esc(c.contact || '-') + '<div style="font-size:11px;color:var(--text-muted);">' + schema.esc(c.phone || '') + '</div></td>' +
        '<td class="mono">' + schema.esc(c.wo || '-') + '</td><td>' + schema.esc(c.scope || '-') + '</td><td class="mono">' + schema.esc(c.limit) + '</td>' +
        '<td class="mono">' + schema.esc(c.valid || '-') + '</td>' +
        '<td><button type="button" class="btn btn-sm btn-danger" data-con-del="' + schema.esc(c.id) + '">Del</button></td></tr>';
    }).join('') : '<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:14px;">No contractors yet.</td></tr>';
  }

  function renderVehicles(g) {
    $('veh-tbody').innerHTML = g.vehicles.length ? g.vehicles.slice().reverse().map(function (v) {
      return '<tr><td class="mono" style="font-weight:700;">' + schema.esc(v.vehNo) + '</td><td>' + schema.esc(v.type) + '</td>' +
        '<td>' + schema.esc(v.driver) + '</td><td>' + schema.esc(v.purpose || '-') + '</td>' +
        '<td class="mono">' + schema.esc(v.inTime + ' / ' + (v.outTime || '—')) + '</td>' +
        '<td><span class="badge ' + (v.outTime ? 'b-gray' : 'b-ok') + '">' + (v.outTime ? 'Exited' : 'Inside') + '</span></td>' +
        '<td>' + (!v.outTime ? '<button type="button" class="btn btn-sm btn-danger" data-veh-exit="' + schema.esc(v.uid) + '">Exit</button>' : '') + '</td></tr>';
    }).join('') : '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:14px;">No vehicles logged yet.</td></tr>';
  }

  function renderInward(g) {
    $('in-date').value = $('in-date').value || schema.todayISO();
    var prevChl = $('in-chl').value;
    var openChl = g.challans.filter(function (c) { return c.type !== 'Non-Returnable' && c.status !== 'CLOSED'; });
    $('in-chl').innerHTML = '<option value="">No Linked Challan</option>' + openChl.map(function (c) {
      return '<option value="' + schema.esc(c.challanNo) + '">' + schema.esc(c.challanNo + ' — ' + c.party) + '</option>';
    }).join('');
    if (prevChl && openChl.some(function (c) { return c.challanNo === prevChl; })) $('in-chl').value = prevChl;
    var q = ($('in-filter-q').value || '').trim().toLowerCase();
    var fc = $('in-filter-cat').value;
    var rows = g.inward.filter(function (m) {
      if (fc && m.cat !== fc) return false;
      if (q && [m.ref, m.from, m.veh, m.desc, m.chlRef].join(' ').toLowerCase().indexOf(q) === -1) return false;
      return true;
    }).reverse();
    $('in-tbody').innerHTML = rows.length ? rows.map(function (m) {
      return '<tr><td class="mono">' + schema.esc(m.ref) + '</td><td class="mono">' + schema.esc(m.date) + '</td>' +
        '<td>' + schema.esc(m.from) + '<div class="mono" style="font-size:10.5px;color:var(--text-muted);">' + schema.esc(m.veh || '') + '</div></td>' +
        '<td><strong>' + schema.esc(m.desc) + '</strong></td><td class="mono">' + schema.esc(m.qty + ' ' + m.unit) + '</td>' +
        '<td class="mono">' + (m.netWt > 0 ? (m.netWt + ' kg') : '—') + '</td>' +
        '<td>' + (m.tpiDue ? '<span class="badge b-warn">' + schema.esc(m.tpiDue) + '</span> ' : '') +
        (m.photo ? '<button type="button" class="btn btn-sm" data-view-photo="' + schema.esc(m.ref) + '" data-photo-src="in">Photo</button>' : '') + '</td></tr>';
    }).join('') : '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:14px;">No inward entries yet.</td></tr>';
  }

  function renderOutward(g) {
    $('out-date').value = $('out-date').value || schema.todayISO();
    $('out-tbody').innerHTML = g.outward.length ? g.outward.slice().reverse().map(function (m) {
      return '<tr><td class="mono">' + schema.esc(m.ref) + '</td><td class="mono">' + schema.esc(m.date) + '</td>' +
        '<td>' + schema.esc(m.to) + '<div class="mono" style="font-size:10.5px;color:var(--text-muted);">' + schema.esc(m.veh || '') + '</div></td>' +
        '<td><strong>' + schema.esc(m.desc) + '</strong></td><td class="mono">' + schema.esc(m.qty + ' ' + m.unit) + '</td>' +
        '<td class="mono">' + schema.esc((m.eway ? 'EW:' + m.eway : '—') + (m.netWt > 0 ? ' · ' + m.netWt + 'kg' : '')) + '</td>' +
        '<td><button type="button" class="btn btn-sm" data-out-to-chl="' + schema.esc(m.ref) + '">Challan</button>' +
        (m.photo ? ' <button type="button" class="btn btn-sm" data-view-out-photo="' + schema.esc(m.ref) + '">Photo</button>' : '') + '</td></tr>';
    }).join('') : '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:14px;">No outward entries yet.</td></tr>';
  }

  function renderChallans(g) {
    $('chl-tbody').innerHTML = g.challans.length ? g.challans.slice().reverse().map(function (c) {
      var cls = c.status === 'CLOSED' ? 'b-ok' : (c.status === 'PARTIAL' ? 'b-warn' : 'b-bad');
      return '<tr><td class="mono" style="font-weight:700;">' + schema.esc(c.challanNo) + '</td>' +
        '<td class="mono">' + schema.esc(c.date) + '<div style="font-size:10.5px;color:var(--text-muted);">Due: ' + schema.esc(c.dueDate || '—') + '</div></td>' +
        '<td>' + schema.esc(c.party) + '<div class="mono" style="font-size:10.5px;color:var(--text-muted);">' + schema.esc(c.vehicleNo || '') + '</div></td>' +
        '<td>' + schema.esc(c.type) + '</td>' +
        '<td class="mono">' + schema.esc(calcUnitTotals(c.items)) + '</td>' +
        '<td><span class="badge ' + cls + '">' + schema.esc(c.status) + '</span></td>' +
        '<td class="btn-row">' +
          '<button type="button" class="btn btn-sm" data-chl-edit="' + schema.esc(c.challanNo) + '">Edit</button>' +
          '<button type="button" class="btn btn-sm btn-primary" data-chl-print="' + schema.esc(c.challanNo) + '">Print</button>' +
          '<button type="button" class="btn btn-sm" data-chl-wa="' + schema.esc(c.challanNo) + '">WA</button>' +
        '</td></tr>';
    }).join('') : '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:14px;">No challans created yet.</td></tr>';
  }

  function renderActive() {
    var g = loadGate();
    if (activeTab === 'dashboard') renderDashboard(g);
    if (activeTab === 'visitors') renderVisitors(g);
    if (activeTab === 'contractors') renderContractors(g);
    if (activeTab === 'vehicles') renderVehicles(g);
    if (activeTab === 'inward') renderInward(g);
    if (activeTab === 'outward') renderOutward(g);
    if (activeTab === 'challans') renderChallans(g);
  }

  // ---------- CHALLAN v4 MODAL & LOCKED PRINT ----------
  function renderChlRows() {
    $('chl-items-wrap').innerHTML = modalItems.map(function (it, i) {
      return '<div class="chl-item-row">' +
        '<input type="text" placeholder="Item description" data-ci-idx="' + i + '" data-ci-f="desc" value="' + schema.esc(it.desc) + '" />' +
        '<input type="number" step="0.01" min="0" placeholder="Qty" data-ci-idx="' + i + '" data-ci-f="qty" value="' + schema.esc(it.qty) + '" />' +
        '<select data-ci-idx="' + i + '" data-ci-f="unit">' + ['NOS', 'MTR', 'SET', 'KG', 'BOX'].map(function (u) {
          return '<option' + (it.unit === u ? ' selected' : '') + '>' + u + '</option>';
        }).join('') + '</select>' +
        '<input type="number" step="0.01" min="0" placeholder="Rec Back" data-ci-idx="' + i + '" data-ci-f="recBack" value="' + schema.esc(it.recBack || '') + '" />' +
        '<button type="button" class="btn btn-sm btn-danger" data-ci-del="' + i + '">&times;</button>' +
      '</div>';
    }).join('');
  }

  function openChallanModal(challanNo, prefill) {
    var g = loadGate();
    var c = challanNo ? g.challans.find(function (x) { return x.challanNo === challanNo; }) : null;
    $('chl-modal-title').textContent = c ? ('Edit Challan ' + c.challanNo) : 'Create Material Challan v4';
    $('chl-edit-no').value = c ? c.challanNo : '';
    $('chl-type').value = c ? c.type : ((prefill && prefill.type) || 'Returnable');
    $('chl-date').value = c ? c.date : ((prefill && prefill.date) || schema.todayISO());
    $('chl-due').value = c ? c.dueDate : ((prefill && prefill.due) || '');
    $('chl-veh').value = c ? c.vehicleNo : ((prefill && prefill.veh) || '');
    $('chl-party').value = c ? c.party : ((prefill && prefill.party) || cfg.DEFAULT_TO.name);
    $('chl-to-gst').value = c ? c.toGst : cfg.DEFAULT_TO.gst;
    $('chl-note').value = c ? c.note : cfg.DEFAULT_CHALLAN_NOTE;
    modalItems = c ? c.items.map(function (x) { return Object.assign({}, x); }) : ((prefill && prefill.items) || [{ desc: '', qty: 1, unit: 'NOS', recBack: 0 }]);
    renderChlRows();
    $('modal-challan').classList.remove('hidden');
  }

  function printChallan(challanNo) {
    var g = loadGate();
    var c = g.challans.find(function (x) { return x.challanNo === challanNo; });
    if (!c) return;
    var isRet = c.type !== 'Non-Returnable';
    var rows = '';
    for (var i = 0; i < 12; i++) {
      var it = c.items[i] || {};
      rows += '<tr><td style="text-align:center;">' + (i + 1) + '</td><td>' + schema.esc(it.desc || '') + '</td>' +
        '<td style="text-align:center;">' + schema.esc(it.unit || '') + '</td>' +
        '<td style="text-align:right;">' + schema.esc(it.qty || '') + '</td>' +
        '<td style="text-align:right;">' + schema.esc(it.recBack || '') + '</td></tr>';
    }
    $('print-surface').innerHTML =
      '<div style="font-family:Inter,sans-serif;border:2px solid #003B47;padding:14px;max-width:780px;margin:0 auto;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #003B47;padding-bottom:8px;">' +
          '<div><img src="./assets/logo.png" style="height:36px;" alt="BALSONS" /><div style="font-size:10px;color:#334155;">' + schema.esc(c.fromName) + '<br>GST: ' + schema.esc(c.fromGst) + '</div></div>' +
          '<div style="text-align:center;"><div style="font-size:15px;font-weight:900;color:#003B47;">MATERIAL DELIVERY CHALLAN</div><div style="font-size:10px;font-family:monospace;">' + schema.esc(c.challanNo) + '</div></div>' +
          '<div class="chl-stamp">' + (isRet ? 'Not for sale - Returnable Material' : 'Non-Returnable Material') + '</div>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:8px 0;font-size:11px;border-bottom:1px solid #cbd5e1;">' +
          '<div><strong>To:</strong> ' + schema.esc(c.party) + '<br>GST: ' + schema.esc(c.toGst) + '</div>' +
          '<div style="text-align:right;"><strong>Date:</strong> ' + schema.esc(c.date) + '<br><strong>Vehicle:</strong> ' + schema.esc(c.vehicleNo || '-') + '<br><strong>Expected Back:</strong> ' + schema.esc(c.dueDate || '-') + '</div>' +
        '</div>' +
        '<table style="width:100%;border-collapse:collapse;font-size:11px;margin:10px 0;" border="1" cellpadding="5">' +
          '<thead><tr style="background:#ECFAFC;"><th>Sr</th><th>Description</th><th>Unit</th><th>Qty</th><th>Rec Back</th></tr></thead>' +
          '<tbody>' + rows + '</tbody>' +
          '<tfoot><tr><th colspan="3" style="text-align:right;">Unit-Wise Total</th><td colspan="2" class="mono"><strong>' + schema.esc(calcUnitTotals(c.items)) + '</strong></td></tr></tfoot>' +
        '</table>' +
        '<div style="font-size:10px;margin-bottom:16px;white-space:pre-line;"><strong>Note:</strong> ' + schema.esc(c.note) + '</div>' +
        '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;text-align:center;font-size:10.5px;padding-top:26px;">' +
          '<div style="border-top:1px solid #000;padding-top:4px;">Receiver Signature</div>' +
          '<div style="border-top:1px solid #000;padding-top:4px;">Security Gate Sign</div>' +
          '<div style="border-top:1px solid #000;padding-top:4px;">For BHLS (Authorized)</div>' +
        '</div>' +
      '</div>';
    setTimeout(function () { root.print(); }, 150);
  }

  // ---------- SMART UNIVERSAL QR ROUTER ----------
  function stopQr() {
    if (html5Qr) {
      try { html5Qr.stop().catch(function () {}); } catch (e) {}
    }
  }

  function handleQr(raw) {
    var parsed = qr.parseUniversalQR(raw);
    var route = qr.routeQrForGate(parsed);
    var resEl = $('qr-result');
    var br = storage.get(cfg.STORAGE_KEYS.bridge, storage.defaults.bridge());
    var html = '<div class="callout"><strong>Detected:</strong> <span class="badge b-teal">' + schema.esc(parsed.type.toUpperCase()) + '</span> <strong class="mono">' + schema.esc(parsed.id) + '</strong>';

    if (parsed.type === 'employee') {
      var emp = (br.hr_to_gate || []).find(function (x) { return String(x.empId).toUpperCase() === parsed.id; });
      if (emp) {
        html += '<div style="margin-top:6px;">Gate Pass: <span class="badge ' + (emp.status === 'ACTIVE' ? 'b-ok' : 'b-bad') + '">' + schema.esc(emp.status) + '</span> &bull; ' + schema.esc(emp.name) + '</div>';
      } else {
        html += '<div style="margin-top:6px;font-size:11.5px;color:var(--text-muted);">Employee not in HR→Gate bridge yet (ask HR to Publish Roster).</div>';
      }
      html += '<div style="margin-top:8px;"><a class="btn btn-sm btn-primary" href="./hr-verify.html?id=' + encodeURIComponent(parsed.id) + '" target="_blank" rel="noopener noreferrer">Open Read-Only Verify Card</a></div>';
    } else if (parsed.type === 'challan') {
      html += '<div style="margin-top:8px;"><button type="button" class="btn btn-sm btn-primary" id="btn-qr-act-chl">Open in Challan v4 Tab</button></div>';
    } else if (parsed.type === 'tool') {
      var gp = (br.store_to_gate || []).filter(function (p) { return String(p.toolCode).toUpperCase() === parsed.id; });
      html += '<div style="margin-top:6px;">Store Gate Passes found: <strong>' + gp.length + '</strong></div>';
      html += '<div style="margin-top:8px;"><button type="button" class="btn btn-sm btn-primary" id="btn-qr-act-tool">Load Tool Code in Inward</button></div>';
    }
    html += '</div>';
    resEl.innerHTML = html;
    resEl.classList.remove('hidden');

    var bChl = $('btn-qr-act-chl');
    if (bChl) bChl.addEventListener('click', function () {
      stopQr(); $('modal-qr').classList.add('hidden'); switchTab(route.tab);
      var hit = loadGate().challans.find(function (c) { return String(c.challanNo).toUpperCase() === String(parsed.id).toUpperCase(); });
      if (hit) toast('Challan ' + hit.challanNo + ' — Status: ' + hit.status);
    });
    var bTool = $('btn-qr-act-tool');
    if (bTool) bTool.addEventListener('click', function () {
      stopQr(); $('modal-qr').classList.add('hidden'); switchTab('inward');
      $('in-desc').value = route.fill.toolCode; // Tool code ONLY — never employee data!
    });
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
      if (e && e.key === cfg.STORAGE_KEYS.bridge) renderActive();
    });
    upd();
    setInterval(upd, 1000);
  }

  document.addEventListener('DOMContentLoaded', function () {
    $('hdr-user').textContent = session.username;
    if (session.role === 'admin') $('hdr-back-admin').classList.remove('hidden');
    updateModeUI();

    document.querySelectorAll('.nav-dd > button').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var dd = btn.parentElement;
        var was = dd.classList.contains('open');
        document.querySelectorAll('.nav-dd.open').forEach(function (d) { d.classList.remove('open'); });
        if (!was) dd.classList.add('open');
      });
    });
    document.addEventListener('click', function (e) {
      if (!e.target.closest('.nav-dd')) document.querySelectorAll('.nav-dd.open').forEach(function (d) { d.classList.remove('open'); });
    });
    document.querySelectorAll('[data-gt-tab]').forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-gt-tab')); });
    });
    document.querySelectorAll('[data-close]').forEach(function (b) {
      b.addEventListener('click', function () { $(b.getAttribute('data-close')).classList.add('hidden'); });
    });

    $('btn-lock').addEventListener('click', async function () { stopQr(); await auth.logoutServer(sync); root.location.replace('./index.html'); });
    $('btn-mode-toggle').addEventListener('click', async function () {
      if (editMode === 'admin') { editMode = 'guard'; updateModeUI(); toast('Switched to safe Guard mode.'); return; }
      var pin = root.prompt('Enter your 6-digit PIN to unlock Gate Admin edit mode:');
      if (!pin) return;
      if (!schema.isValidPin6(pin)) { toast('PIN must be strictly 6 digits.'); return; }
      var ok = false;
      var appCfg = storage.get(cfg.STORAGE_KEYS.config, {}) || {};
      var admEp = (appCfg.endpoints && appCfg.endpoints.admin) || '';
      if (admEp && navigator.onLine && session.authMode === 'server') {
        var srv = await sync.postJSON(admEp, { action: 'login', username: session.username, pin6: pin }, { target: 'admin' });
        ok = !!(srv && srv.ok && (!srv.user || srv.user.role === session.role));
        if (ok && (srv.serverToken || srv.token)) {
          session.serverToken = srv.serverToken || srv.token;
          storage.set(cfg.STORAGE_KEYS.session, session);
        }
      } else {
        var admLocal = storage.get(cfg.STORAGE_KEYS.admin, {}) || {};
        var hasLocal = Array.isArray(admLocal.users) && admLocal.users.some(function (u) { return u && u.username === session.username; });
        if (!hasLocal && session.authMode === 'server') {
          toast('Online connection required to verify 6-digit PIN on this device.');
          return;
        }
        var v = await auth.verifyLocalLogin(session.username, pin);
        ok = !!v.ok;
      }
      if (!ok) { toast('Invalid 6-digit PIN.'); return; }
      editMode = 'admin';
      updateModeUI();
      toast('Gate Admin edit mode unlocked.');
    });

    // Visitors
    $('form-visitor').addEventListener('submit', function (e) {
      e.preventDefault();
      var g = loadGate();
      var passNo = idgen.nextSeqId(g.visitors, 'passNo', 'VIS-', 3);
      g.visitors.push({
        uid: 'V' + Date.now(), passNo: passNo,
        name: $('vis-name').value.trim(), phone: $('vis-phone').value.trim(), company: $('vis-company').value.trim(),
        host: $('vis-host').value.trim(), purpose: $('vis-purpose').value.trim(), idProof: $('vis-idproof').value.trim(),
        inTime: nowTime(), outTime: ''
      });
      saveGate(g); e.target.reset(); renderVisitors(g); toast('Issued Visitor Pass ' + passNo);
    });
    $('vis-tbody').addEventListener('click', function (e) {
      var ex = e.target.closest('[data-vis-exit]');
      if (ex) {
        var g = loadGate();
        var v = g.visitors.find(function (x) { return x.uid === ex.getAttribute('data-vis-exit'); });
        if (v) { v.outTime = nowTime(); saveGate(g); renderVisitors(g); toast(v.passNo + ' checked out.'); }
        return;
      }
      var pr = e.target.closest('[data-vis-print]');
      if (pr) {
        var v2 = loadGate().visitors.find(function (x) { return x.uid === pr.getAttribute('data-vis-print'); });
        if (!v2) return;
        $('print-surface').innerHTML = '<div style="border:2px solid #003B47;padding:16px;max-width:360px;margin:0 auto;font-family:Inter,sans-serif;">' +
          '<img src="./assets/logo.png" style="height:30px;margin-bottom:8px;" alt="BALSONS" />' +
          '<h3 style="margin:0 0 6px;">VISITOR GATE PASS: ' + schema.esc(v2.passNo) + '</h3>' +
          '<div><strong>' + schema.esc(v2.name) + '</strong> (' + schema.esc(v2.company || '-') + ')</div>' +
          '<div>Host: ' + schema.esc(v2.host) + ' | In: ' + schema.esc(v2.inTime) + '</div><div>Purpose: ' + schema.esc(v2.purpose) + '</div></div>';
        setTimeout(function () { root.print(); }, 120);
      }
    });

    // Contractors
    $('form-contractor').addEventListener('submit', function (e) {
      e.preventDefault();
      var g = loadGate();
      var id = idgen.nextSeqId(g.contractors, 'id', 'CON-', 3);
      g.contractors.push({
        id: id, name: $('con-name').value.trim(), contact: $('con-contact').value.trim(),
        phone: $('con-phone').value.trim(), wo: $('con-wo').value.trim(), scope: $('con-scope').value.trim(),
        limit: Number($('con-limit').value) || 20, valid: $('con-valid').value, status: 'Active'
      });
      saveGate(g); e.target.reset(); renderContractors(g); toast('Added contractor ' + id);
    });
    $('con-tbody').addEventListener('click', function (e) {
      var del = e.target.closest('[data-con-del]');
      if (!del || !requireAdminEdit()) return;
      var id = del.getAttribute('data-con-del');
      if (typeof root.confirm === 'function' && !root.confirm('Delete contractor ' + id + '?')) return;
      var g = loadGate();
      g.contractors = g.contractors.filter(function (c) { return c.id !== id; });
      saveGate(g); renderContractors(g);
    });

    // Vehicles
    $('form-vehicle').addEventListener('submit', function (e) {
      e.preventDefault();
      var g = loadGate();
      g.vehicles.push({
        uid: 'VH' + Date.now(), vehNo: $('veh-no').value.trim().toUpperCase(), type: $('veh-type').value,
        driver: $('veh-driver').value.trim(), phone: $('veh-phone').value.trim(), lic: $('veh-lic').value.trim(),
        purpose: $('veh-purpose').value.trim(), inTime: nowTime(), outTime: ''
      });
      saveGate(g); e.target.reset(); renderVehicles(g); toast('Vehicle checked in.');
    });
    $('veh-tbody').addEventListener('click', function (e) {
      var ex = e.target.closest('[data-veh-exit]');
      if (!ex) return;
      var g = loadGate();
      var v = g.vehicles.find(function (x) { return x.uid === ex.getAttribute('data-veh-exit'); });
      if (v) { v.outTime = nowTime(); saveGate(g); renderVehicles(g); }
    });

    // Weighbridge live previews + photos
    var calcNet = function (gId, tId, outId) {
      var gross = parseFloat($(gId).value || 0), tare = parseFloat($(tId).value || 0);
      $(outId).textContent = (gross > 0 && tare >= 0 && gross >= tare) ? ('Net Wt: ' + (gross - tare).toFixed(2) + ' kg') : 'Net Wt: —';
    };
    ['in-gross', 'in-tare'].forEach(function (id) { $(id).addEventListener('input', function () { calcNet('in-gross', 'in-tare', 'in-net-preview'); }); });
    ['out-gross', 'out-tare'].forEach(function (id) { $(id).addEventListener('input', function () { calcNet('out-gross', 'out-tare', 'out-net-preview'); }); });
    $('in-photo').addEventListener('change', function (e) { compressPhoto(e.target.files && e.target.files[0], function (u) { pendingInPhoto = u; if (u) toast('Inward photo attached.'); }); });
    $('out-photo').addEventListener('change', function (e) { compressPhoto(e.target.files && e.target.files[0], function (u) { pendingOutPhoto = u; if (u) toast('Outward photo attached.'); }); });

    // Inward submit (auto-matches linked Returnable Challan recBack!)
    $('form-inward').addEventListener('submit', function (e) {
      e.preventDefault();
      var g = loadGate();
      var ref = idgen.nextSeqId(g.inward, 'ref', 'IN-', 4);
      var gross = parseFloat($('in-gross').value || 0), tare = parseFloat($('in-tare').value || 0);
      var netWt = (gross > 0 && tare >= 0 && gross >= tare) ? Number((gross - tare).toFixed(2)) : 0;
      var rec = {
        ref: ref, date: $('in-date').value, cat: $('in-cat').value, from: $('in-from').value.trim(),
        veh: $('in-veh').value.trim().toUpperCase(), chlRef: $('in-chl').value, desc: $('in-desc').value.trim(),
        qty: Number($('in-qty').value) || 0, unit: $('in-unit').value, netWt: netWt, tpiDue: $('in-tpi').value,
        photo: pendingInPhoto
      };
      g.inward.push(rec);
      var chlMsg = '';
      if (rec.chlRef) {
        var ch = g.challans.find(function (c) { return c.challanNo === rec.chlRef; });
        if (ch) {
          var qLower = rec.desc.toLowerCase();
          var exact = ch.items.filter(function (it) { return it.desc && it.desc.trim().toLowerCase() === qLower; });
          var matches = exact.length ? exact : ch.items.filter(function (it) {
            return it.desc && (it.desc.toLowerCase().indexOf(qLower) !== -1 || qLower.indexOf(it.desc.toLowerCase()) !== -1);
          });
          if (matches.length === 1) {
            matches[0].recBack = Number(matches[0].recBack || 0) + rec.qty;
            ch.status = schema.computeChallanStatus(ch.items, ch.type);
            chlMsg = ' — matched ' + ch.challanNo + ' (' + ch.status + ')';
          } else if (matches.length > 1) {
            chlMsg = ' — ' + matches.length + ' items match on ' + ch.challanNo + '; update Rec Back manually.';
          } else {
            chlMsg = ' — no item match on ' + ch.challanNo + '; update Rec Back manually.';
          }
        }
      }
      pendingInPhoto = '';
      saveGate(g); e.target.reset(); $('in-net-preview').textContent = 'Net Wt: —';
      renderInward(g); toast('Logged inward ' + ref + chlMsg);
    });
    ['in-filter-q', 'in-filter-cat'].forEach(function (id) { $(id).addEventListener('input', function () { renderInward(loadGate()); }); });
    function isSafePhotoSrc(src) {
      var s = String(src || '');
      return /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(s) || !!schema.sanitizeUrl(s);
    }
    $('in-tbody').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-view-photo]');
      if (!btn) return;
      var rec = loadGate().inward.find(function (x) { return x.ref === btn.getAttribute('data-view-photo'); });
      if (rec && isSafePhotoSrc(rec.photo)) { $('photo-viewer-img').src = rec.photo; $('modal-photo').classList.remove('hidden'); }
    });

    // Outward submit + Convert to Challan
    $('form-outward').addEventListener('submit', function (e) {
      e.preventDefault();
      var g = loadGate();
      var ref = idgen.nextSeqId(g.outward, 'ref', 'OUT-', 4);
      var gross = parseFloat($('out-gross').value || 0), tare = parseFloat($('out-tare').value || 0);
      var netWt = (gross > 0 && tare >= 0 && gross >= tare) ? Number((gross - tare).toFixed(2)) : 0;
      g.outward.push({
        ref: ref, date: $('out-date').value, type: $('out-type').value, to: $('out-to').value.trim(),
        veh: $('out-veh').value.trim().toUpperCase(), desc: $('out-desc').value.trim(),
        qty: Number($('out-qty').value) || 0, unit: $('out-unit').value, due: $('out-due').value,
        eway: $('out-eway').value.trim(), netWt: netWt, photo: pendingOutPhoto, status: 'Dispatched'
      });
      pendingOutPhoto = '';
      saveGate(g); e.target.reset(); $('out-net-preview').textContent = 'Net Wt: —';
      renderOutward(g); toast('Logged outward ' + ref);
    });
    $('out-tbody').addEventListener('click', function (e) {
      var vp = e.target.closest('[data-view-out-photo]');
      if (vp) {
        var r = loadGate().outward.find(function (x) { return x.ref === vp.getAttribute('data-view-out-photo'); });
        if (r && isSafePhotoSrc(r.photo)) { $('photo-viewer-img').src = r.photo; $('modal-photo').classList.remove('hidden'); }
        return;
      }
      var btn = e.target.closest('[data-out-to-chl]');
      if (!btn) return;
      var m = loadGate().outward.find(function (x) { return x.ref === btn.getAttribute('data-out-to-chl'); });
      if (m) openChallanModal('', { date: m.date, veh: m.veh, due: m.due, party: m.to, type: m.type === 'Consumables' ? 'Non-Returnable' : 'Returnable', items: [{ desc: m.desc, qty: m.qty, unit: m.unit, recBack: 0 }] });
    });

    // Challan v4 modal & actions
    $('btn-new-challan').addEventListener('click', function () { openChallanModal(''); });
    $('btn-chl-add').addEventListener('click', function () { openChallanModal(''); });
    $('btn-chl-add-row').addEventListener('click', function () {
      if (modalItems.length >= 12) { toast('Locked Challan v4 supports up to 12 rows.'); return; }
      modalItems.push({ desc: '', qty: 1, unit: 'NOS', recBack: 0 });
      renderChlRows();
    });
    $('chl-items-wrap').addEventListener('input', function (e) {
      var idx = e.target.getAttribute('data-ci-idx');
      var f = e.target.getAttribute('data-ci-f');
      if (idx == null || !f) return;
      modalItems[Number(idx)][f] = (f === 'qty' || f === 'recBack') ? (Number(e.target.value) || 0) : e.target.value;
    });
    $('chl-items-wrap').addEventListener('click', function (e) {
      var del = e.target.closest('[data-ci-del]');
      if (!del) return;
      modalItems.splice(Number(del.getAttribute('data-ci-del')), 1);
      renderChlRows();
    });
    $('form-challan').addEventListener('submit', function (e) {
      e.preventDefault();
      var g = loadGate();
      var editNo = $('chl-edit-no').value.trim();
      if (editNo && !requireAdminEdit()) return;
      var validItems = modalItems.filter(function (it) { return it && String(it.desc || '').trim() && Number(it.qty) > 0; }).slice(0, 12);
      if (!validItems.length) { toast('Add at least one line item with description and qty > 0.'); return; }
      var overRec = validItems.some(function (it) { return Number(it.recBack || 0) > Number(it.qty || 0); });
      var chlNo = editNo || idgen.nextChallanNo(g.challans, $('chl-date').value);
      var obj = schema.createChallan({
        challanNo: chlNo, type: $('chl-type').value, date: $('chl-date').value, dueDate: $('chl-due').value,
        vehicleNo: $('chl-veh').value, party: $('chl-party').value, toGst: $('chl-to-gst').value,
        note: $('chl-note').value, items: validItems
      });
      var idx = g.challans.findIndex(function (x) { return x.challanNo === chlNo; });
      if (idx >= 0) g.challans[idx] = obj;
      else g.challans.push(obj);
      saveGate(g); $('modal-challan').classList.add('hidden');
      renderActive();
      toast('Saved Challan ' + chlNo + (overRec ? ' (Warning: Rec Back exceeds Qty on an item)' : ''));
    });
    $('chl-tbody').addEventListener('click', function (e) {
      var ed = e.target.closest('[data-chl-edit]'); if (ed) { if (requireAdminEdit()) openChallanModal(ed.getAttribute('data-chl-edit')); return; }
      var pr = e.target.closest('[data-chl-print]'); if (pr) { printChallan(pr.getAttribute('data-chl-print')); return; }
      var wa = e.target.closest('[data-chl-wa]');
      if (wa) {
        var c = loadGate().challans.find(function (x) { return x.challanNo === wa.getAttribute('data-chl-wa'); });
        if (!c) return;
        var txt = encodeURIComponent('*BALSONS CHALLAN v4*\nNo: ' + c.challanNo + '\nDate: ' + c.date + '\nVeh: ' + (c.vehicleNo || '-') + '\nTotals: ' + calcUnitTotals(c.items));
        root.open('https://wa.me/?text=' + txt, '_blank', 'noopener,noreferrer');
      }
    });
    $('btn-chl-csv').addEventListener('click', function () {
      var g = loadGate();
      csv.downloadCSV('BALSONS_v2027_Challans_' + schema.todayISO() + '.csv',
        ['Challan No', 'Date', 'Vehicle', 'Due Date', 'Type', 'Status', 'Party', 'Items', 'Totals'],
        g.challans.map(function (c) { return [c.challanNo, c.date, c.vehicleNo, c.dueDate, c.type, c.status, c.party, c.items.length, calcUnitTotals(c.items)]; }));
    });

    // Close pending Store Returnable Tool Pass
    $('spass-tbody').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-close-pass]');
      if (!btn) return;
      var pid = btn.getAttribute('data-close-pass');
      var chl = root.prompt('Enter Returnable Challan No (blank if direct return):', '') || '';
      var br = storage.get(cfg.STORAGE_KEYS.bridge, storage.defaults.bridge());
      var hit = null;
      (br.store_to_gate || []).forEach(function (p) {
        if (p.passId === pid) { p.status = 'CLOSED'; p.challanNo = chl; hit = p; }
      });
      if (hit) {
        br.gate_to_store = br.gate_to_store || [];
        br.gate_to_store.push({ challanNo: chl, passId: pid, toolCode: hit.toolCode, qty: hit.qty, closedAt: schema.nowISO() });
        br.updatedAt = schema.nowISO();
        storage.set(cfg.STORAGE_KEYS.bridge, br);
        toast('Pass ' + pid + ' closed — Store notified.');
        renderDashboard(loadGate());
      }
    });

    // Daily report & Backup & Sync
    $('btn-daily-report').addEventListener('click', function () {
      var g = loadGate();
      var today = schema.todayISO();
      $('print-surface').innerHTML = '<div style="font-family:Inter,sans-serif;max-width:740px;margin:0 auto;">' +
        '<h2>BALSONS Main Gate Daily Report — ' + schema.esc(today) + '</h2>' +
        '<p>Inward: ' + g.inward.filter(function (x) { return x.date === today; }).length + ' | Outward: ' + g.outward.filter(function (x) { return x.date === today; }).length +
        ' | Open Returnables: ' + g.challans.filter(function (x) { return x.type !== 'Non-Returnable' && x.status !== 'CLOSED'; }).length + '</p></div>';
      setTimeout(function () { root.print(); }, 120);
    });
    $('btn-gate-backup').addEventListener('click', function () {
      var blob = new Blob([JSON.stringify(loadGate(), null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a'); a.href = url; a.download = 'BALSONS_v2027_Gate_Backup_' + schema.todayISO() + '.json';
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    });
    $('btn-sync-gate').addEventListener('click', async function () {
      var appCfg = storage.get(cfg.STORAGE_KEYS.config, {}) || {};
      var ep = (appCfg.endpoints && appCfg.endpoints.gate) || '';
      if (!ep) { toast('Set Gate DB Web App URL in Admin first.'); return; }
      var btn = $('btn-sync-gate'); btn.disabled = true;
      try {
        var res = await sync.postJSON(ep, { action: 'syncAll', data: loadGate() }, { target: 'gate', queueIfOffline: true });
        if (res && res.ok) toast('Gate synced to Google Sheets!');
        else if (res && res.queued) toast('Offline — queued Gate sync.');
        else toast((res && res.error) || 'Gate sync failed.');
      } finally { btn.disabled = false; }
    });

    // Smart QR Scanner modal
    var openQr = function () { $('qr-result').classList.add('hidden'); $('modal-qr').classList.remove('hidden'); };
    $('btn-open-qr').addEventListener('click', openQr);
    $('btn-dash-qr').addEventListener('click', openQr);
    $('btn-mob-qr').addEventListener('click', openQr);
    $('btn-qr-close').addEventListener('click', function () { stopQr(); $('modal-qr').classList.add('hidden'); });
    $('btn-qr-go').addEventListener('click', function () { handleQr($('qr-manual').value); });
    $('btn-qr-start').addEventListener('click', function () {
      if (typeof root.Html5Qrcode === 'undefined') { toast('QR library unavailable.'); return; }
      if (!html5Qr) html5Qr = new root.Html5Qrcode('qr-reader');
      html5Qr.start({ facingMode: 'environment' }, { fps: 10, qrbox: 220 }, function (txt) {
        $('qr-manual').value = txt; handleQr(txt); stopQr();
      }, function () {}).catch(function (err) { toast('Camera error: ' + ((err && err.message) || err)); });
    });
    $('btn-qr-stop').addEventListener('click', stopQr);
    $('qr-file').addEventListener('change', async function (e) {
      var f = e.target.files && e.target.files[0]; if (!f || typeof root.Html5Qrcode === 'undefined') return;
      if (!html5Qr) html5Qr = new root.Html5Qrcode('qr-reader');
      try { var t = await html5Qr.scanFile(f, true); $('qr-manual').value = t; handleQr(t); }
      catch (err) { toast('No QR found in image.'); }
    });

    startIdleWatcher();
    renderActive();
  });
})(window);
