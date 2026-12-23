/* BALSONS Enterprise Command Portal v2027 — Store Manager Controller (Phase 6)
 * Guarantees:
 *   - Starts strictly in safe STOREKEEPER mode unless Admin (ZERO hardcoded 1234 PIN!)
 *   - Supports STOREKEEPER / PROCUREMENT (locks destructive & issue actions) / ADMIN (6-digit PIN)
 *   - Full inline & modal editable workspace for all 261 SKUs (preserves HF-010/HF-079 null TBD)
 *   - Safety Lock blocks issuing expired TPI/Cal tools unless Admin explicitly overrides
 *   - Canonical Store -> HR HOLD_EXIT bridge & Store -> Gate -> Store returnable pass loop
 *   - Offline-first Chart.js analytics, crisp SVG category icons, QR sticker sheets, GST 18% RFQ PDF
 */
(function (root) {
  'use strict';

  var cfg = root.BHLS.config;
  var schema = root.BHLS.schema;
  var storage = root.BHLS.storage;
  var idgen = root.BHLS.idgen;
  var csv = root.BHLS.csv;
  var qr = root.BHLS.qr;
  var seed = root.BHLS.storeSeed || { tools: [], hseGaps: [] };
  var auth = root.BHLS.auth.createAuthService(storage);
  var sync = root.BHLS.sync.createSyncClient({ store: storage });

  var guard = auth.guardPage('store', root.location.pathname);
  if (!guard.allowed) {
    root.location.replace(guard.redirect);
    return;
  }
  var session = guard.session;
  // Safe default: only Admin session starts in admin edit mode; Store seat starts in storekeeper mode!
  var viewMode = (session.role === 'admin') ? 'admin' : 'storekeeper';
  var activeTab = 'dashboard';
  var catPage = 1;
  var CAT_PAGE_SIZE = 50;
  var rfqPage = 1;
  var RFQ_PAGE_SIZE = 60;
  var chartCat = null;
  var chartSpec = null;
  var html5Qr = null;
  var sigDirty = false;
  var sigCtx = null;
  var stkTool = null;

  var CAT_COLORS = {
    'Hardware & Fasteners': '#0396AF',
    'Lifting & Rigging Equipment': '#dc2626',
    'Power Tools & Equipment': '#d97706',
    'Measuring & Testing Instruments': '#7c3aed',
    'Cables & Connectivity': '#0284c7',
    'Consumables & Chemicals': '#059669',
    'Safety & PPE': '#ea580c'
  };

  function $(id) { return document.getElementById(id); }

  function toast(msg) {
    var old = $('st-toast');
    if (old) old.remove();
    var el = document.createElement('div');
    el.id = 'st-toast';
    el.className = 'toast';
    el.textContent = String(msg);
    document.body.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.remove(); }, 3000);
  }

  function catSvgData(category, code) {
    var bg = CAT_COLORS[category] || '#003B47';
    var pfx = (cfg.STORE_CAT_PREFIXES && cfg.STORE_CAT_PREFIXES[category]) || String(code || 'TL').slice(0, 2);
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80">' +
      '<rect width="80" height="80" rx="14" fill="' + bg + '"/>' +
      '<text x="40" y="47" font-family="Arial,sans-serif" font-size="24" font-weight="800" fill="#ffffff" text-anchor="middle">' +
      schema.esc(pfx) + '</text></svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  function cloneSeedTools() {
    return (seed.tools || []).map(function (t) { return schema.createTool(t); });
  }
  function cloneSeedGaps() {
    return (seed.hseGaps || []).map(function (g, i) {
      return {
        gapId: g.gapId || ('HSE-' + String(i + 1).padStart(3, '0')),
        area: g.area || '',
        item: g.item || '',
        spec: g.spec || '',
        uom: g.uom || 'EA',
        trigger: g.trigger || '',
        priority: g.priority || 'High',
        status: g.status || 'OPEN',
        updatedAt: g.updatedAt || schema.nowISO()
      };
    });
  }

  function loadStore() {
    var raw = storage.get(cfg.STORAGE_KEYS.store, null);
    if (!raw || !Array.isArray(raw.tools)) {
      var init = {
        tools: cloneSeedTools(),
        loans: [],
        hseGaps: cloneSeedGaps(),
        historyLog: [{ logId: 'LOG-INIT', timestamp: schema.nowISO(), actor: 'system', action: 'SEED', ref: 'BASELINE', detail: 'Loaded ' + (seed.tools || []).length + ' SKUs & ' + (seed.hseGaps || []).length + ' HSE gaps' }]
      };
      storage.set(cfg.STORAGE_KEYS.store, init);
      return init;
    }
    return {
      tools: raw.tools,
      loans: Array.isArray(raw.loans) ? raw.loans : [],
      hseGaps: Array.isArray(raw.hseGaps) ? raw.hseGaps : cloneSeedGaps(),
      historyLog: Array.isArray(raw.historyLog) ? raw.historyLog : []
    };
  }

  function saveStore(st) {
    if (st.historyLog && st.historyLog.length > 1000) st.historyLog.length = 1000;
    var res = storage.set(cfg.STORAGE_KEYS.store, st);
    if (!res.ok) toast(res.error || 'Storage full — export backup JSON!');
    return res;
  }

  function pushLog(st, action, ref, detail) {
    st.historyLog = Array.isArray(st.historyLog) ? st.historyLog : [];
    st.historyLog.unshift({
      logId: 'LOG-' + Date.now() + '-' + Math.floor(Math.random() * 999),
      timestamp: schema.nowISO(),
      actor: session.username,
      action: action,
      ref: String(ref || ''),
      detail: String(detail || '').slice(0, 260)
    });
  }

  function loadBridge() {
    return storage.get(cfg.STORAGE_KEYS.bridge, storage.defaults.bridge());
  }

  function publishHolds(loans) {
    var br = loadBridge();
    br.store_to_hr = schema.computeExitClearanceHolds(loans);
    br.updatedAt = schema.nowISO();
    storage.set(cfg.STORAGE_KEYS.bridge, br);
  }

  function canMutateCatalog() {
    if (viewMode === 'procurement') {
      toast('Procurement mode is read-only for stock/issue actions. Switch to Storekeeper or Admin.');
      return false;
    }
    return true;
  }

  function requireAdminMode() {
    if (viewMode === 'admin') return true;
    toast('Unlock ADMIN mode with your 6-digit PIN to delete or reset data.');
    return false;
  }

  function updateModeUI() {
    $('sel-view-mode').value = viewMode;
    $('btn-reset-baseline').classList.toggle('hidden', viewMode !== 'admin');
    $('btn-cat-add').disabled = (viewMode === 'procurement');
    $('btn-dash-add').disabled = (viewMode === 'procurement');
  }

  function switchTab(t) {
    activeTab = t;
    document.querySelectorAll('.st-tab').forEach(function (s) {
      s.classList.toggle('hidden', s.id !== 'view-' + t);
    });
    document.querySelectorAll('[data-st-tab]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-st-tab') === t);
    });
    renderActive();
  }

  function fmtMoney(n) {
    var v = Number(n) || 0;
    return '₹' + v.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }

  function getFilteredTools(st) {
    var q = ($('cat-q').value || '').trim().toLowerCase();
    var fc = $('cat-f-cat').value;
    var fs = $('cat-f-spec').value;
    var ff = $('cat-f-flag').value;
    var fsite = $('cat-f-site').value;
    return st.tools.filter(function (t) {
      if (fc && t.category !== fc) return false;
      if (fs && t.specStatus !== fs) return false;
      if (fsite && (t.site || 'JTRWF Project') !== fsite) return false;
      if (ff === 'tbd' && t.qty !== null && t.qty !== undefined) return false;
      if (ff === 'cert' && !t.certReq) return false;
      if (ff === 'rent' && t.buyRent !== 'Evaluate Rent') return false;
      if (ff === 'issued' && !(Number(t.issuedQty) > 0)) return false;
      if (q && [t.toolCode, t.name, t.spec, t.bin, t.notes, t.site].join(' ').toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
  }

  function populateDynamicFilters(st) {
    var catSel = $('cat-f-cat');
    var prevCat = catSel.value;
    var cats = Object.keys(cfg.STORE_CAT_PREFIXES || {});
    catSel.innerHTML = '<option value="">All Categories</option>' + cats.map(function (c) {
      return '<option value="' + schema.esc(c) + '">' + schema.esc(c) + '</option>';
    }).join('');
    if (prevCat) catSel.value = prevCat;

    var siteSel = $('cat-f-site');
    var prevSite = siteSel.value;
    var sites = [];
    st.tools.forEach(function (t) {
      var s = t.site || 'JTRWF Project';
      if (sites.indexOf(s) === -1) sites.push(s);
    });
    siteSel.innerHTML = '<option value="">All Sites</option>' + sites.sort().map(function (s) {
      return '<option value="' + schema.esc(s) + '">' + schema.esc(s) + '</option>';
    }).join('');
    if (prevSite && sites.indexOf(prevSite) !== -1) siteSel.value = prevSite;

    var tlCat = $('tl-cat');
    if (!tlCat.options.length) {
      tlCat.innerHTML = cats.map(function (c) {
        return '<option value="' + schema.esc(c) + '">' + schema.esc(c) + '</option>';
      }).join('');
    }
  }

  function getLowStock(st) {
    return st.tools.filter(function (t) {
      if (t.minPar === null || t.minPar === undefined) return false;
      var av = schema.availQty(t);
      return av !== null && av <= Number(t.minPar);
    });
  }

  // ---------- RENDERERS ----------
  function renderCharts(st) {
    if (typeof root.Chart === 'undefined') return;
    var cats = Object.keys(cfg.STORE_CAT_PREFIXES || {});
    var catCounts = cats.map(function (c) {
      return st.tools.filter(function (t) { return t.category === c; }).length;
    });
    var shortLabels = cats.map(function (c) { return cfg.STORE_CAT_PREFIXES[c] || c.slice(0, 3); });
    var colors = cats.map(function (c) { return CAT_COLORS[c] || '#003B47'; });

    var c1 = $('chart-cat');
    if (c1) {
      if (chartCat) chartCat.destroy();
      chartCat = new root.Chart(c1, {
        type: 'bar',
        data: { labels: shortLabels, datasets: [{ label: 'SKUs', data: catCounts, backgroundColor: colors, borderRadius: 6 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } }
      });
    }

    var comp = st.tools.filter(function (t) { return t.specStatus === 'Complete'; }).length;
    var part = st.tools.filter(function (t) { return t.specStatus === 'Partial - Verify'; }).length;
    var act = st.tools.filter(function (t) { return t.specStatus === 'ACTION: Spec Needed'; }).length;
    var c2 = $('chart-spec');
    if (c2) {
      if (chartSpec) chartSpec.destroy();
      chartSpec = new root.Chart(c2, {
        type: 'doughnut',
        data: {
          labels: ['Complete', 'Partial - Verify', 'ACTION: Spec Needed'],
          datasets: [{ data: [comp, part, act], backgroundColor: ['#16a34a', '#d97706', '#dc2626'] }]
        },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } }
      });
    }
  }

  function renderDashboard(st) {
    var today = schema.todayISO();
    var totalUnits = st.tools.reduce(function (s, t) { return s + (t.qty != null ? Number(t.qty) || 0 : 0); }, 0);
    var tbdTools = st.tools.filter(function (t) { return t.qty === null || t.qty === undefined; });
    var activeLoans = st.loans.filter(function (l) { return String(l.status || '').toUpperCase() !== 'RETURNED'; });
    var holds = schema.computeExitClearanceHolds(st.loans);
    var tpiAlerts = st.tools.filter(function (t) {
      var s = schema.getTpiState(t, today);
      return s === 'expired' || s === 'soon';
    });
    var openHse = st.hseGaps.filter(function (g) { return g.status !== 'CLOSED'; });

    $('kpi-skus').textContent = String(st.tools.length);
    $('kpi-skus-sub').textContent = st.tools.filter(function (t) { return t.certReq; }).length + ' cert-req · ' + st.tools.filter(function (t) { return t.buyRent === 'Evaluate Rent'; }).length + ' rental';
    $('kpi-units').textContent = String(totalUnits % 1 ? totalUnits.toFixed(1) : totalUnits);
    $('kpi-units-sub').textContent = tbdTools.length + ' TBD qty SKU(s)';
    $('kpi-loans').textContent = String(activeLoans.length);
    $('kpi-holds-sub').textContent = holds.length + ' HR HOLD_EXIT';
    $('kpi-tpi').textContent = String(tpiAlerts.length);
    $('kpi-hse-sub').textContent = openHse.length + ' open HSE gaps';

    var banner = $('dash-tbd-banner');
    if (tbdTools.length) {
      banner.innerHTML = '<strong>Action Required:</strong> ' + tbdTools.length + ' SKU(s) still have <strong>TBD</strong> quantity (' +
        schema.esc(tbdTools.map(function (t) { return t.toolCode; }).slice(0, 6).join(', ')) +
        '). <button type="button" class="btn btn-sm btn-primary" id="btn-jump-tbd" style="margin-left:8px;">Edit TBD SKUs</button>';
      banner.classList.remove('hidden');
      var jb = $('btn-jump-tbd');
      if (jb) jb.addEventListener('click', function () { $('cat-f-flag').value = 'tbd'; catPage = 1; switchTab('catalog'); });
    } else {
      banner.classList.add('hidden');
    }

    // Gate -> Store closed passes
    var br = loadBridge();
    var gClosed = (br.gate_to_store || []).slice(-10).reverse();
    $('gr-cnt').textContent = String(gClosed.length);
    $('dash-gr-tbody').innerHTML = gClosed.length ? gClosed.map(function (p) {
      return '<tr><td class="mono">' + schema.esc(p.passId || p.challanNo || '-') + '</td>' +
        '<td class="mono">' + schema.esc(p.toolCode) + '</td><td class="mono">' + schema.esc(p.qty) + '</td>' +
        '<td>' + (p.acknowledged ? '<span class="badge b-ok">ACK</span>' : '<button type="button" class="btn btn-sm btn-primary" data-ack-pass="' + schema.esc(p.passId) + '">Ack &amp; Close</button>') + '</td></tr>';
    }).join('') : '<tr><td colspan="4" style="text-align:center;color:var(--text-muted);padding:12px;">No gate-returned passes yet.</td></tr>';

    // Low stock
    var low = getLowStock(st);
    $('lo-cnt').textContent = String(low.length);
    $('dash-lo-tbody').innerHTML = low.length ? low.slice(0, 10).map(function (t) {
      return '<tr><td class="mono"><strong>' + schema.esc(t.toolCode) + '</strong></td>' +
        '<td>' + schema.esc(t.name) + '</td>' +
        '<td class="mono"><span class="badge b-bad">' + schema.esc(schema.availQty(t)) + ' / ' + schema.esc(t.minPar) + '</span></td></tr>';
    }).join('') : '<tr><td colspan="3" style="text-align:center;color:var(--text-muted);padding:12px;">No low-stock reorder alerts.</td></tr>';

    renderCharts(st);
  }

  function renderCatalog(st) {
    populateDynamicFilters(st);
    var rows = getFilteredTools(st);
    $('cat-count').textContent = String(rows.length);
    var totalPages = Math.max(1, Math.ceil(rows.length / CAT_PAGE_SIZE));
    if (catPage > totalPages) catPage = totalPages;
    var slice = rows.slice((catPage - 1) * CAT_PAGE_SIZE, catPage * CAT_PAGE_SIZE);
    var onlineImgs = $('chk-online-imgs').checked;
    var today = schema.todayISO();

    $('cat-tbody').innerHTML = slice.length ? slice.map(function (t) {
      var fallback = catSvgData(t.category, t.toolCode);
      var imgSrc = (onlineImgs && schema.sanitizeUrl(t.imgUrl)) ? schema.sanitizeUrl(t.imgUrl) : fallback;
      var av = schema.availQty(t);
      var qtyHtml = (t.qty === null || t.qty === undefined)
        ? '<span class="tbd-pill">TBD</span>'
        : '<input type="number" step="0.01" min="0" class="inline-num" data-inline-qty="' + schema.esc(t.toolCode) + '" value="' + schema.esc(t.qty) + '" ' + (viewMode === 'procurement' ? 'disabled' : '') + ' />';
      var stBadge = t.specStatus === 'Complete' ? 'b-ok' : (t.specStatus === 'ACTION: Spec Needed' ? 'b-bad' : 'b-warn');
      var tpi = schema.getTpiState(t, today);
      var tpiBadge = tpi === 'expired' ? '<span class="badge b-bad">EXPIRED</span>' :
        tpi === 'soon' ? '<span class="badge b-warn">&le;30d</span>' :
        tpi === 'valid' ? '<span class="badge b-ok">VALID</span>' :
        tpi === 'unscheduled' ? '<span class="badge b-gray">Unsched</span>' : '—';
      var l1 = schema.computeL1Rate(t.rfq);
      return '<tr>' +
        '<td><div class="tool-cell">' +
          '<img class="tool-thumb" src="' + schema.esc(imgSrc) + '" data-fallback="' + schema.esc(fallback) + '" alt="' + schema.esc(t.toolCode) + '" loading="lazy" />' +
          '<div><div class="mono" style="font-weight:800;color:var(--bhls-teal);">' + schema.esc(t.toolCode) + '</div>' +
          '<div style="font-weight:700;">' + schema.esc(t.name) + '</div>' +
          '<div style="font-size:11px;color:var(--text-muted);">' + schema.esc(t.spec.slice(0, 72)) + '</div></div></div></td>' +
        '<td><div>' + schema.esc(t.category) + '</div><div style="font-size:11px;color:var(--text-muted);">' + schema.esc(t.site || 'JTRWF Project') + (t.bin ? (' · Bin ' + schema.esc(t.bin)) : '') + '</div></td>' +
        '<td><div style="display:flex;align-items:center;gap:6px;">' + qtyHtml + '<span style="font-size:10.5px;">' + schema.esc(t.uom) + '</span></div>' +
          '<div style="font-size:10.5px;color:var(--text-muted);" class="mono">Avail: ' + (av === null ? 'TBD' : schema.esc(av)) + (t.issuedQty > 0 ? (' · Out: ' + schema.esc(t.issuedQty)) : '') + '</div></td>' +
        '<td><span class="badge ' + stBadge + '">' + schema.esc(t.specStatus) + '</span>' +
          '<div style="margin-top:3px;display:flex;gap:4px;flex-wrap:wrap;">' +
          (t.certReq ? '<span class="badge b-info">CERT</span>' : '') +
          (t.buyRent === 'Evaluate Rent' ? '<span class="badge b-teal">RENT</span>' : '') + '</div></td>' +
        '<td>' + tpiBadge + '<div class="mono" style="font-size:10.5px;">' + schema.esc(t.tpiExpiry || t.calExpiry || '') + '</div></td>' +
        '<td class="mono">' + (l1 > 0 ? fmtMoney(l1) : '—') + '</td>' +
        '<td class="btn-row">' +
          '<button type="button" class="btn btn-sm" data-tl-edit="' + schema.esc(t.toolCode) + '">Edit</button>' +
          '<button type="button" class="btn btn-sm btn-dark" data-tl-qr="' + schema.esc(t.toolCode) + '">QR</button>' +
          (viewMode === 'admin' ? '<button type="button" class="btn btn-sm btn-danger" data-tl-del="' + schema.esc(t.toolCode) + '">Del</button>' : '') +
        '</td></tr>';
    }).join('') : '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:16px;">No matching tools found.</td></tr>';

    // Attach offline image fallback cleanly without inline onerror
    $('cat-tbody').querySelectorAll('img.tool-thumb').forEach(function (img) {
      img.addEventListener('error', function () {
        var fb = img.getAttribute('data-fallback');
        if (fb && img.src !== fb) img.src = fb;
      });
    });

    $('cat-pager-info').innerHTML = '<span>Showing page ' + catPage + ' of ' + totalPages + ' (' + rows.length + ' total)</span>' +
      '<div class="btn-row">' +
        '<button type="button" class="btn btn-sm" id="btn-pg-prev"' + (catPage <= 1 ? ' disabled' : '') + '>&larr; Prev</button>' +
        '<button type="button" class="btn btn-sm" id="btn-pg-next"' + (catPage >= totalPages ? ' disabled' : '') + '>Next &rarr;</button>' +
      '</div>';
    var bp = $('btn-pg-prev'), bn = $('btn-pg-next');
    if (bp) bp.addEventListener('click', function () { catPage--; renderCatalog(loadStore()); });
    if (bn) bn.addEventListener('click', function () { catPage++; renderCatalog(loadStore()); });
  }

  function renderIssue(st) {
    $('ln-tool-list').innerHTML = st.tools.map(function (t) {
      return '<option value="' + schema.esc(t.toolCode) + '">' + schema.esc(t.name) + '</option>';
    }).join('');
    var br = loadBridge();
    $('ln-emp-list').innerHTML = (br.hr_to_gate || []).map(function (e) {
      return '<option value="' + schema.esc(e.empId) + '">' + schema.esc(e.name + ' (' + e.status + ')') + '</option>';
    }).join('');

    var holds = schema.computeExitClearanceHolds(st.loans);
    $('hold-cnt').textContent = String(holds.length);
    $('holds-tbody').innerHTML = holds.length ? holds.map(function (h) {
      return '<tr><td class="mono"><strong>' + schema.esc(h.empId) + '</strong></td>' +
        '<td class="mono">' + schema.esc(h.openToolsCount) + '</td>' +
        '<td><span class="badge b-bad">HOLD_EXIT</span></td></tr>';
    }).join('') : '<tr><td colspan="3" style="text-align:center;color:var(--text-muted);padding:12px;">No active exit-clearance holds.</td></tr>';

    var passes = (br.store_to_gate || []).slice(-10).reverse();
    $('gpass-tbody').innerHTML = passes.length ? passes.map(function (p) {
      return '<tr><td class="mono">' + schema.esc(p.passId) + '</td><td class="mono">' + schema.esc(p.toolCode) + '</td>' +
        '<td class="mono">' + schema.esc(p.qty) + '</td>' +
        '<td><span class="badge ' + (p.status === 'CLOSED' ? 'b-ok' : 'b-warn') + '">' + schema.esc(p.status) + '</span></td></tr>';
    }).join('') : '<tr><td colspan="4" style="text-align:center;color:var(--text-muted);padding:12px;">No Store→Gate tool passes yet.</td></tr>';

    var lf = $('ln-filter').value;
    var loans = st.loans.filter(function (l) {
      if (lf === 'ALL') return true;
      return String(l.status || '').toUpperCase() === lf;
    }).slice().reverse();
    $('loans-tbody').innerHTML = loans.length ? loans.map(function (l) {
      var isOpen = String(l.status || '').toUpperCase() !== 'RETURNED';
      var safeSig = /^data:image\/(jpeg|png|webp);base64,/i.test(l.sigUrl || '') ? l.sigUrl : '';
      return '<tr><td class="mono">' + schema.esc(l.loanId) + '</td>' +
        '<td><div class="mono" style="font-weight:700;">' + schema.esc(l.toolCode) + '</div><div style="font-size:11px;">' + schema.esc(l.toolName) + '</div></td>' +
        '<td class="mono">' + schema.esc(l.qty) + '</td>' +
        '<td><strong>' + schema.esc(l.holderName) + '</strong><div class="mono" style="font-size:10.5px;color:var(--text-muted);">' + schema.esc(l.empId || 'No Emp ID') + '</div></td>' +
        '<td class="mono">' + schema.esc(l.issuedAt) + '<div style="font-size:10.5px;color:var(--text-muted);">Due: ' + schema.esc(l.dueDate || '—') + '</div></td>' +
        '<td>' + (safeSig ? '<img src="' + schema.esc(safeSig) + '" alt="Sign" style="height:26px;border:1px solid var(--border);border-radius:4px;" />' : '—') + '</td>' +
        '<td><span class="badge ' + (isOpen ? 'b-warn' : 'b-ok') + '">' + schema.esc(l.status) + '</span></td>' +
        '<td>' + (isOpen ? '<button type="button" class="btn btn-sm btn-primary" data-ln-ret="' + schema.esc(l.loanId) + '">Return</button>' : schema.esc(l.returnedAt || '')) + '</td></tr>';
    }).join('') : '<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:12px;">No loans in this view.</td></tr>';
  }

  function renderCompliance(st) {
    var today = schema.todayISO();
    // Multi-site summary
    var siteMap = {};
    st.tools.forEach(function (t) {
      var s = t.site || 'JTRWF Project';
      siteMap[s] = siteMap[s] || { skus: 0, qty: 0, issued: 0, tbd: 0 };
      siteMap[s].skus++;
      if (t.qty === null || t.qty === undefined) siteMap[s].tbd++;
      else siteMap[s].qty += Number(t.qty) || 0;
      siteMap[s].issued += Number(t.issuedQty) || 0;
    });
    $('site-tbody').innerHTML = Object.keys(siteMap).sort().map(function (s) {
      var m = siteMap[s];
      return '<tr><td><strong>' + schema.esc(s) + '</strong></td><td class="mono">' + m.skus + '</td>' +
        '<td class="mono">' + (m.qty % 1 ? m.qty.toFixed(1) : m.qty) + '</td><td class="mono">' + m.issued + '</td>' +
        '<td class="mono">' + Math.max(0, m.qty - m.issued) + '</td><td class="mono">' + m.tbd + '</td></tr>';
    }).join('');

    // TPI & Calibration
    var certTools = st.tools.filter(function (t) { return t.certReq; });
    var cf = $('comp-filter').value;
    var filtered = certTools.filter(function (t) {
      return cf === 'all' || schema.getTpiState(t, today) === cf;
    });
    $('comp-cnt').textContent = String(certTools.length);
    $('comp-tbody').innerHTML = filtered.length ? filtered.map(function (t) {
      var s = schema.getTpiState(t, today);
      var b = s === 'expired' ? 'b-bad' : (s === 'soon' ? 'b-warn' : (s === 'valid' ? 'b-ok' : 'b-gray'));
      return '<tr><td class="mono"><strong>' + schema.esc(t.toolCode) + '</strong></td><td>' + schema.esc(t.name) + '</td>' +
        '<td>' + schema.esc(t.tpiAgency || '—') + '<div class="mono" style="font-size:10.5px;">' + schema.esc(t.certNo || '') + '</div></td>' +
        '<td class="mono">' + schema.esc(t.tpiExpiry || '—') + '</td><td class="mono">' + schema.esc(t.calExpiry || '—') + '</td>' +
        '<td><span class="badge ' + b + '">' + s.toUpperCase() + '</span></td>' +
        '<td><button type="button" class="btn btn-sm" data-tl-edit="' + schema.esc(t.toolCode) + '">Update Cert</button></td></tr>';
    }).join('') : '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:12px;">No matching cert-required items.</td></tr>';

    // Rental Burn-Rate
    var rentals = st.tools.filter(function (t) { return t.buyRent === 'Evaluate Rent'; });
    $('rent-tbody').innerHTML = rentals.length ? rentals.map(function (t) {
      var br = schema.calcRentalBurnRate(t, today);
      var badge = br.recommendation === 'BUY_NOW' ? 'b-bad' : (br.recommendation === 'RENT_OK' ? 'b-ok' : 'b-gray');
      return '<tr><td class="mono"><strong>' + schema.esc(t.toolCode) + '</strong></td><td>' + schema.esc(t.name) + '</td>' +
        '<td class="mono">' + (t.qty === null ? 'TBD' : schema.esc(t.qty)) + '</td>' +
        '<td class="mono">' + fmtMoney(t.rental && t.rental.dailyHireRate) + '</td>' +
        '<td class="mono">' + br.days + '</td><td class="mono">' + fmtMoney(br.accrued) + '</td>' +
        '<td class="mono">' + fmtMoney(br.buyPrice) + '</td><td class="mono">' + br.pct + '%</td>' +
        '<td><span class="badge ' + badge + '">' + br.recommendation + '</span></td>' +
        '<td><button type="button" class="btn btn-sm" data-tl-edit="' + schema.esc(t.toolCode) + '">Edit Rate</button></td></tr>';
    }).join('') : '<tr><td colspan="10" style="text-align:center;color:var(--text-muted);padding:12px;">No Evaluate Rent SKUs.</td></tr>';
  }

  function renderRfq(st) {
    var mode = $('rfq-filter').value;
    var rows = st.tools.filter(function (t) {
      var r = t.rfq || {};
      var hasQuote = (Number(r.vendorA) > 0 || Number(r.vendorB) > 0 || Number(r.vendorC) > 0);
      if (mode === 'quoted') return hasQuote;
      if (mode === 'spec_needed') return t.specStatus === 'ACTION: Spec Needed';
      return true;
    });
    var quotedCount = 0;
    var tbdQuotedCount = 0;
    var grandTotal = 0;
    st.tools.forEach(function (t) {
      var l1 = schema.computeL1Rate(t.rfq);
      if (l1 > 0) {
        quotedCount++;
        if (t.qty === null || t.qty === undefined) {
          tbdQuotedCount++;
        } else {
          var gst = (t.rfq && t.rfq.gstPct != null) ? Number(t.rfq.gstPct) : 18;
          grandTotal += l1 * Number(t.qty) * (1 + gst / 100);
        }
      }
    });
    $('rfq-summary').textContent = quotedCount + ' quoted item(s) · Total L1 (incl. GST): ' + fmtMoney(grandTotal) +
      (tbdQuotedCount ? (' · ' + tbdQuotedCount + ' quoted SKU(s) have TBD qty (excluded)') : '');

    var totalPages = Math.max(1, Math.ceil(rows.length / RFQ_PAGE_SIZE));
    if (rfqPage > totalPages) rfqPage = totalPages;
    var pageRows = rows.slice((rfqPage - 1) * RFQ_PAGE_SIZE, rfqPage * RFQ_PAGE_SIZE);

    $('rfq-tbody').innerHTML = pageRows.length ? pageRows.map(function (t) {
      var r = t.rfq || {};
      var l1 = schema.computeL1Rate(r);
      var gst = r.gstPct != null ? Number(r.gstPct) : 18;
      var isTbd = (t.qty === null || t.qty === undefined);
      var q = isTbd ? 0 : Number(t.qty);
      var tot = l1 > 0 && !isTbd ? l1 * q * (1 + gst / 100) : 0;
      var totHtml = isTbd && l1 > 0 ? '<span class="tbd-pill">TBD Qty</span>' : (tot > 0 ? fmtMoney(tot) : '—');
      return '<tr><td class="mono"><strong>' + schema.esc(t.toolCode) + '</strong></td>' +
        '<td>' + schema.esc(t.name) + '</td><td class="mono">' + (isTbd ? '<span class="tbd-pill">TBD</span>' : schema.esc(t.qty)) + '</td>' +
        '<td><input type="text" class="inline-num" style="text-align:left;" data-rfq-code="' + schema.esc(t.toolCode) + '" data-rfq-f="hsn" value="' + schema.esc(r.hsn || '') + '" /></td>' +
        '<td><input type="number" step="0.01" min="0" class="inline-num" data-rfq-code="' + schema.esc(t.toolCode) + '" data-rfq-f="vendorA" value="' + schema.esc(r.vendorA || '') + '" /></td>' +
        '<td><input type="number" step="0.01" min="0" class="inline-num" data-rfq-code="' + schema.esc(t.toolCode) + '" data-rfq-f="vendorB" value="' + schema.esc(r.vendorB || '') + '" /></td>' +
        '<td><input type="number" step="0.01" min="0" class="inline-num" data-rfq-code="' + schema.esc(t.toolCode) + '" data-rfq-f="vendorC" value="' + schema.esc(r.vendorC || '') + '" /></td>' +
        '<td class="mono" style="font-weight:700;">' + (l1 > 0 ? fmtMoney(l1) : '—') + '</td>' +
        '<td><input type="number" step="0.01" min="0" max="28" class="inline-num" style="width:62px;" data-rfq-code="' + schema.esc(t.toolCode) + '" data-rfq-f="gstPct" value="' + schema.esc(gst) + '" /></td>' +
        '<td class="mono" style="font-weight:700;">' + totHtml + '</td></tr>';
    }).join('') : '<tr><td colspan="10" style="text-align:center;color:var(--text-muted);padding:14px;">No items in this filter. Switch to "All 261+ SKUs" to enter vendor rates.</td></tr>';
    if (rows.length > RFQ_PAGE_SIZE) {
      $('rfq-tbody').innerHTML += '<tr><td colspan="10" style="text-align:right;background:var(--surface-alt);">' +
        '<span style="font-size:11.5px;color:var(--text-muted);margin-right:10px;">Page ' + rfqPage + ' of ' + totalPages + ' (' + rows.length + ' SKUs)</span>' +
        '<button type="button" class="btn btn-sm" id="btn-rfq-prev"' + (rfqPage <= 1 ? ' disabled' : '') + '>&larr; Prev</button> ' +
        '<button type="button" class="btn btn-sm" id="btn-rfq-next"' + (rfqPage >= totalPages ? ' disabled' : '') + '>Next &rarr;</button></td></tr>';
      var rp = $('btn-rfq-prev'), rn = $('btn-rfq-next');
      if (rp) rp.addEventListener('click', function () { rfqPage--; renderRfq(loadStore()); });
      if (rn) rn.addEventListener('click', function () { rfqPage++; renderRfq(loadStore()); });
    }
  }

  function renderHse(st) {
    $('hse-cnt').textContent = String(st.hseGaps.length);
    $('hse-tbody').innerHTML = st.hseGaps.map(function (g) {
      var stCls = g.status === 'CLOSED' ? 'b-ok' : (g.status === 'ORDERED' ? 'b-warn' : 'b-bad');
      return '<tr><td class="mono">' + schema.esc(g.gapId) + '</td><td>' + schema.esc(g.area) + '</td>' +
        '<td><strong>' + schema.esc(g.item) + '</strong><div style="font-size:11px;color:var(--text-muted);">' + schema.esc(g.spec) + '</div></td>' +
        '<td style="font-size:11px;">' + schema.esc(g.trigger) + '</td>' +
        '<td><span class="badge ' + (g.priority === 'High' ? 'b-bad' : 'b-warn') + '">' + schema.esc(g.priority) + '</span></td>' +
        '<td><select data-hse-status="' + schema.esc(g.gapId) + '" style="width:auto;padding:4px 6px;font-size:11px;">' +
          ['OPEN', 'ORDERED', 'CLOSED'].map(function (s) { return '<option' + (g.status === s ? ' selected' : '') + '>' + s + '</option>'; }).join('') +
        '</select> <span class="badge ' + stCls + '">' + schema.esc(g.status) + '</span></td>' +
        '<td>' + (g.promotedCode ? ('<span class="badge b-ok mono">' + schema.esc(g.promotedCode) + '</span>') :
          '<button type="button" class="btn btn-sm btn-primary" data-hse-promote="' + schema.esc(g.gapId) + '">Promote to Catalog</button>') + '</td></tr>';
    }).join('');

    var low = getLowStock(st);
    $('ind-cnt').textContent = String(low.length);
    $('ind-tbody').innerHTML = low.length ? low.map(function (t) {
      var av = schema.availQty(t) || 0;
      var ord = Math.max(1, Number(t.minPar) * 2 - av);
      var l1 = schema.computeL1Rate(t.rfq);
      return '<tr><td class="mono"><strong>' + schema.esc(t.toolCode) + '</strong></td><td>' + schema.esc(t.name) + '</td>' +
        '<td class="mono">' + av + '</td><td class="mono">' + schema.esc(t.minPar) + '</td>' +
        '<td class="mono" style="font-weight:700;">' + ord + ' ' + schema.esc(t.uom) + '</td>' +
        '<td class="mono">' + (l1 > 0 ? fmtMoney(l1 * ord) : '—') + '</td></tr>';
    }).join('') : '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:12px;">No items below Min Par. Set Min Par in Catalog to enable auto-indent.</td></tr>';

    $('log-tbody').innerHTML = (st.historyLog || []).slice(0, 60).map(function (l) {
      return '<tr><td class="mono" style="white-space:nowrap;">' + schema.esc(String(l.timestamp || '').replace('T', ' ').slice(0, 19)) + '</td>' +
        '<td class="mono">' + schema.esc(l.actor) + '</td><td><span class="badge b-info">' + schema.esc(l.action) + '</span></td>' +
        '<td class="mono">' + schema.esc(l.ref) + '</td><td>' + schema.esc(l.detail) + '</td></tr>';
    }).join('');
  }

  function renderActive() {
    var st = loadStore();
    if (activeTab === 'dashboard') renderDashboard(st);
    if (activeTab === 'catalog') renderCatalog(st);
    if (activeTab === 'issue') renderIssue(st);
    if (activeTab === 'compliance') renderCompliance(st);
    if (activeTab === 'rfq') renderRfq(st);
    if (activeTab === 'hse') renderHse(st);
  }

  // ---------- TOOL MODAL ----------
  function openToolModal(code) {
    if (!canMutateCatalog()) return;
    var st = loadStore();
    populateDynamicFilters(st);
    var t = code ? st.tools.find(function (x) { return x.toolCode === code; }) : null;
    $('tl-is-edit').value = t ? '1' : '0';
    $('tl-modal-title').textContent = t ? ('Edit Tool ' + t.toolCode) : 'Add New Tool SKU';
    $('tl-code').value = t ? t.toolCode : '';
    $('tl-cat').value = t ? t.category : 'Hardware & Fasteners';
    $('tl-site').value = t ? (t.site || 'JTRWF Project') : 'JTRWF Project';
    $('tl-name').value = t ? t.name : '';
    $('tl-spec').value = t ? t.spec : '';
    $('tl-uom').value = t ? t.uom : 'EA';
    $('tl-qty').value = (t && t.qty !== null && t.qty !== undefined) ? String(t.qty) : '';
    $('tl-minpar').value = (t && t.minPar !== null && t.minPar !== undefined) ? String(t.minPar) : '';
    $('tl-bin').value = t ? (t.bin || '') : '';
    $('tl-spec-status').value = t ? t.specStatus : 'Complete';
    $('tl-buyrent').value = t ? t.buyRent : 'Buy';
    $('tl-cert-req').checked = !!(t && t.certReq);
    $('tl-tpi-agency').value = t ? (t.tpiAgency || '') : '';
    $('tl-cert-no').value = t ? (t.certNo || '') : '';
    $('tl-tpi-exp').value = t ? (t.tpiExpiry || '') : '';
    $('tl-cal-exp').value = t ? (t.calExpiry || '') : '';
    $('tl-hsn').value = t && t.rfq ? (t.rfq.hsn || '') : '';
    $('tl-gst').value = t && t.rfq && t.rfq.gstPct != null ? String(t.rfq.gstPct) : '18';
    $('tl-va').value = t && t.rfq && t.rfq.vendorA ? String(t.rfq.vendorA) : '';
    $('tl-vb').value = t && t.rfq && t.rfq.vendorB ? String(t.rfq.vendorB) : '';
    $('tl-vc').value = t && t.rfq && t.rfq.vendorC ? String(t.rfq.vendorC) : '';
    $('tl-hire-rate').value = t && t.rental && t.rental.dailyHireRate ? String(t.rental.dailyHireRate) : '';
    $('tl-hire-start').value = t && t.rental ? (t.rental.hireStartDate || '') : '';
    $('tl-cert-url').value = t ? (t.certUrl || '') : '';
    $('tl-notes').value = t ? (t.notes || '') : '';
    $('modal-tool').classList.remove('hidden');
  }

  // ---------- QR STICKER & PRINT SHEETS ----------
  function showSticker(code) {
    var t = loadStore().tools.find(function (x) { return x.toolCode === code; });
    if (!t) return;
    stkTool = t;
    $('stk-title').textContent = 'QR Label — ' + t.toolCode;
    $('stk-meta').innerHTML = '<strong>' + schema.esc(t.name) + '</strong><div class="mono">' + schema.esc(t.toolCode + ' · ' + (t.site || 'JTRWF')) + '</div>';
    var box = $('stk-qr');
    box.innerHTML = '';
    if (typeof root.QRCode !== 'undefined') {
      new root.QRCode(box, { text: JSON.stringify({ toolCode: t.toolCode, name: t.name.slice(0, 40) }), width: 160, height: 160, correctLevel: root.QRCode.CorrectLevel.M });
    } else {
      box.textContent = t.toolCode;
    }
    $('modal-sticker').classList.remove('hidden');
  }

  function printQrSheet(toolsList) {
    var list = (toolsList || []).slice(0, 36);
    if (!list.length) { toast('No tools to print.'); return; }
    var ps = $('print-surface');
    ps.innerHTML = '<div style="font-family:Inter,sans-serif;">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #003B47;padding-bottom:6px;margin-bottom:10px;">' +
        '<img src="./assets/logo.png" style="height:28px;" alt="BALSONS" />' +
        '<strong>Store Asset QR Label Sheet (' + list.length + ' labels)</strong></div>' +
      '<div class="qr-sheet-grid">' +
      list.map(function (t, i) {
        return '<div class="qr-sticker-card"><div class="qr-sticker-box" id="pq-' + i + '"></div>' +
          '<div style="font-size:10px;line-height:1.25;"><div class="mono" style="font-weight:900;font-size:11px;">' + schema.esc(t.toolCode) + '</div>' +
          '<div>' + schema.esc(t.name.slice(0, 36)) + '</div>' +
          '<div style="color:#475569;">' + schema.esc(t.uom) + (t.bin ? (' · ' + schema.esc(t.bin)) : '') + '</div></div></div>';
      }).join('') + '</div></div>';
    if (typeof root.QRCode !== 'undefined') {
      list.forEach(function (t, i) {
        var el = $('pq-' + i);
        if (el) new root.QRCode(el, { text: JSON.stringify({ toolCode: t.toolCode }), width: 64, height: 64, correctLevel: root.QRCode.CorrectLevel.M });
      });
    }
    setTimeout(function () { root.print(); }, 250);
  }

  function printRfqPdf(st) {
    var quoted = st.tools.filter(function (t) { return schema.computeL1Rate(t.rfq) > 0; });
    if (!quoted.length) { toast('Enter at least one vendor quote before printing RFQ PDF.'); return; }
    var subTotal = 0, gstTotal = 0;
    var rows = quoted.map(function (t, i) {
      var r = t.rfq || {};
      var l1 = schema.computeL1Rate(r);
      var qty = (t.qty !== null && t.qty !== undefined) ? Number(t.qty) : 0;
      var gstPct = r.gstPct != null ? Number(r.gstPct) : 18;
      var taxable = l1 * qty;
      var gstAmt = taxable * gstPct / 100;
      subTotal += taxable;
      gstTotal += gstAmt;
      return '<tr><td>' + (i + 1) + '</td><td class="mono">' + schema.esc(t.toolCode) + '</td><td>' + schema.esc(t.name) + '</td>' +
        '<td class="mono">' + schema.esc(r.hsn || '-') + '</td><td style="text-align:right;">' + qty + ' ' + schema.esc(t.uom) + '</td>' +
        '<td style="text-align:right;">' + fmtMoney(l1) + '</td><td style="text-align:right;">' + gstPct + '%</td>' +
        '<td style="text-align:right;"><strong>' + fmtMoney(taxable + gstAmt) + '</strong></td></tr>';
    }).join('');
    $('print-surface').innerHTML =
      '<div style="font-family:Inter,sans-serif;border:2px solid #003B47;padding:16px;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #003B47;padding-bottom:8px;margin-bottom:10px;">' +
          '<div><img src="./assets/logo.png" style="height:34px;" alt="BALSONS" /><div style="font-size:10px;">' + schema.esc(cfg.DEFAULT_FROM.name) + ' · GST: ' + schema.esc(cfg.DEFAULT_FROM.gst) + '</div></div>' +
          '<div style="text-align:right;"><div style="font-size:15px;font-weight:900;color:#003B47;">GST 18% L1 RFQ SUMMARY</div><div style="font-size:10px;">Date: ' + schema.todayISO() + '</div></div>' +
        '</div>' +
        '<table border="1" cellpadding="5" style="width:100%;border-collapse:collapse;font-size:10.5px;">' +
          '<thead><tr style="background:#ECFAFC;"><th>#</th><th>Code</th><th>Description</th><th>HSN</th><th>Qty</th><th>L1 Rate</th><th>GST</th><th>Total</th></tr></thead>' +
          '<tbody>' + rows + '</tbody>' +
          '<tfoot>' +
            '<tr><th colspan="7" style="text-align:right;">Taxable Subtotal</th><td style="text-align:right;">' + fmtMoney(subTotal) + '</td></tr>' +
            '<tr><th colspan="7" style="text-align:right;">Total GST</th><td style="text-align:right;">' + fmtMoney(gstTotal) + '</td></tr>' +
            '<tr style="background:#ECFAFC;"><th colspan="7" style="text-align:right;">Grand Total (incl. GST)</th><td style="text-align:right;"><strong>' + fmtMoney(subTotal + gstTotal) + '</strong></td></tr>' +
          '</tfoot>' +
        '</table>' +
      '</div>';
    setTimeout(function () { root.print(); }, 180);
  }

  // ---------- SIGNATURE PAD ----------
  function initSignaturePad() {
    var c = $('sig-canvas');
    if (!c) return;
    sigCtx = c.getContext('2d');
    sigCtx.lineWidth = 2.2;
    sigCtx.lineCap = 'round';
    sigCtx.strokeStyle = '#003B47';
    var drawing = false;
    var getPos = function (e) {
      var rect = c.getBoundingClientRect();
      var pt = e.touches ? e.touches[0] : e;
      return { x: (pt.clientX - rect.left) * (c.width / rect.width), y: (pt.clientY - rect.top) * (c.height / rect.height) };
    };
    var start = function (e) { e.preventDefault(); drawing = true; sigDirty = true; var p = getPos(e); sigCtx.beginPath(); sigCtx.moveTo(p.x, p.y); };
    var move = function (e) { if (!drawing) return; e.preventDefault(); var p = getPos(e); sigCtx.lineTo(p.x, p.y); sigCtx.stroke(); };
    var end = function () { drawing = false; };
    c.addEventListener('mousedown', start); c.addEventListener('mousemove', move); root.addEventListener('mouseup', end);
    c.addEventListener('touchstart', start, { passive: false }); c.addEventListener('touchmove', move, { passive: false }); c.addEventListener('touchend', end);
    $('btn-sig-clear').addEventListener('click', function () { sigCtx.clearRect(0, 0, c.width, c.height); sigDirty = false; });
  }

  function updateLoanToolMeta() {
    var code = ($('ln-tool').value || '').trim().toUpperCase();
    var box = $('ln-tool-meta');
    var t = loadStore().tools.find(function (x) { return x.toolCode === code; });
    if (!t) { box.classList.add('hidden'); return; }
    var av = schema.availQty(t);
    var tpi = schema.getTpiState(t, schema.todayISO());
    box.className = 'callout ' + (tpi === 'expired' ? 'bad' : (tpi === 'soon' ? 'warn' : ''));
    box.innerHTML = '<strong>' + schema.esc(t.name) + '</strong> &bull; Avail: <strong>' + (av === null ? 'TBD' : av) + ' ' + schema.esc(t.uom) + '</strong>' +
      (t.certReq ? (' &bull; TPI/Cal: <strong>' + tpi.toUpperCase() + '</strong>' + (tpi === 'expired' ? ' — SAFETY LOCK ACTIVE!' : '')) : '');
    box.classList.remove('hidden');
  }

  // ---------- QR SCANNER ----------
  function stopQr() {
    if (html5Qr) { try { html5Qr.stop().catch(function () {}); } catch (e) {} }
  }
  function handleQr(raw) {
    var p = qr.parseUniversalQR(raw);
    var box = $('qr-result');
    var html = '<div class="callout"><strong>Detected:</strong> <span class="badge b-teal">' + schema.esc(p.type.toUpperCase()) + '</span> <strong class="mono">' + schema.esc(p.id) + '</strong>';
    if (p.type === 'tool') {
      html += '<div style="margin-top:6px;"><button type="button" class="btn btn-sm btn-primary" id="btn-qr-load-tool">Load in Issue Form</button> <button type="button" class="btn btn-sm" id="btn-qr-edit-tool">Edit SKU</button></div>';
    } else if (p.type === 'employee') {
      html += '<div style="margin-top:6px;"><button type="button" class="btn btn-sm btn-primary" id="btn-qr-load-emp">Assign to Issue Form</button></div>';
    }
    html += '</div>';
    box.innerHTML = html;
    box.classList.remove('hidden');
    var bt = $('btn-qr-load-tool');
    if (bt) bt.addEventListener('click', function () { stopQr(); $('modal-qr').classList.add('hidden'); switchTab('issue'); $('ln-tool').value = p.id; updateLoanToolMeta(); });
    var be = $('btn-qr-edit-tool');
    if (be) be.addEventListener('click', function () { stopQr(); $('modal-qr').classList.add('hidden'); openToolModal(p.id); });
    var bemp = $('btn-qr-load-emp');
    if (bemp) bemp.addEventListener('click', function () {
      stopQr(); $('modal-qr').classList.add('hidden'); switchTab('issue'); $('ln-empid').value = p.id;
      var hit = (loadBridge().hr_to_gate || []).find(function (e) { return String(e.empId).toUpperCase() === p.id; });
      if (hit && hit.name) {
        $('ln-holder').value = hit.name;
        if (hit.status && hit.status !== 'ACTIVE') toast('WARNING: ' + hit.empId + ' status is ' + hit.status + '!');
      }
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

  // ---------- BOOTSTRAP ----------
  document.addEventListener('DOMContentLoaded', function () {
    $('hdr-user').textContent = session.username;
    if (session.role === 'admin') $('hdr-back-admin').classList.remove('hidden');
    updateModeUI();
    initSignaturePad();

    document.querySelectorAll('[data-st-tab]').forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-st-tab')); });
    });
    document.querySelectorAll('[data-close]').forEach(function (b) {
      b.addEventListener('click', function () { $(b.getAttribute('data-close')).classList.add('hidden'); });
    });
    $('btn-lock').addEventListener('click', async function () { stopQr(); await auth.logoutServer(sync); root.location.replace('./index.html'); });

    // Mode switcher (Admin unlock requires 6-digit PIN; zero hardcoded PIN!)
    $('sel-view-mode').addEventListener('change', async function (e) {
      var target = e.target.value;
      if (target !== 'admin') {
        viewMode = target;
        updateModeUI();
        renderActive();
        toast('Switched to ' + target.toUpperCase() + ' mode.');
        return;
      }
      if (session.role === 'admin') {
        viewMode = 'admin'; updateModeUI(); renderActive(); return;
      }
      var pin = root.prompt('Enter your 6-digit PIN to unlock Store Admin mode:');
      if (!pin || !schema.isValidPin6(pin)) {
        toast('PIN must be strictly 6 digits.');
        e.target.value = viewMode;
        return;
      }
      var ok = false;
      var appCfg = storage.get(cfg.STORAGE_KEYS.config, {}) || {};
      var admEp = (appCfg.endpoints && appCfg.endpoints.admin) || '';
      if (admEp && navigator.onLine && session.authMode === 'server') {
        var srv = await sync.postJSON(admEp, { action: 'login', username: session.username, pin6: pin }, { target: 'admin' });
        ok = !!(srv && srv.ok && (!srv.user || srv.user.role === session.role));
        if (ok && (srv.serverToken || srv.token)) { session.serverToken = srv.serverToken || srv.token; storage.set(cfg.STORAGE_KEYS.session, session); }
      } else {
        var admLocal = storage.get(cfg.STORAGE_KEYS.admin, {}) || {};
        var hasLocal = Array.isArray(admLocal.users) && admLocal.users.some(function (u) { return u && u.username === session.username; });
        if (!hasLocal && session.authMode === 'server') {
          toast('Online connection required to verify 6-digit PIN on this device.');
          e.target.value = viewMode;
          return;
        }
        var v = await auth.verifyLocalLogin(session.username, pin);
        ok = !!v.ok;
      }
      if (!ok) { toast('Invalid 6-digit PIN.'); e.target.value = viewMode; return; }
      viewMode = 'admin'; updateModeUI(); renderActive(); toast('Store Admin mode unlocked.');
    });

    // Dashboard actions
    $('btn-dash-add').addEventListener('click', function () { openToolModal(''); });
    $('btn-cat-add').addEventListener('click', function () { openToolModal(''); });
    $('btn-dash-issue').addEventListener('click', function () { switchTab('issue'); });
    $('btn-dash-qr-sheet').addEventListener('click', function () { printQrSheet(loadStore().tools); });
    $('btn-cat-qr-sheet').addEventListener('click', function () { printQrSheet(getFilteredTools(loadStore())); });
    var exportCatalogCsv = function () {
      var st = loadStore();
      csv.downloadCSV('BALSONS_v2027_Store_Catalog_' + schema.todayISO() + '.csv',
        ['ToolCode', 'Category', 'Name', 'Spec', 'UOM', 'Qty', 'Issued', 'Avail', 'MinPar', 'Site', 'Bin', 'SpecStatus', 'BuyRent', 'CertReq', 'TpiExpiry', 'CalExpiry', 'L1Rate'],
        st.tools.map(function (t) {
          return [t.toolCode, t.category, t.name, t.spec, t.uom, t.qty === null ? 'TBD' : t.qty, t.issuedQty, schema.availQty(t) === null ? 'TBD' : schema.availQty(t), t.minPar == null ? '' : t.minPar, t.site, t.bin, t.specStatus, t.buyRent, t.certReq ? 'YES' : 'NO', t.tpiExpiry, t.calExpiry, schema.computeL1Rate(t.rfq)];
        }));
    };
    $('btn-dash-csv').addEventListener('click', exportCatalogCsv);
    $('btn-cat-csv').addEventListener('click', exportCatalogCsv);
    $('btn-dash-backup').addEventListener('click', function () {
      var blob = new Blob([JSON.stringify(loadStore(), null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a'); a.href = url; a.download = 'BALSONS_v2027_Store_Backup_' + schema.todayISO() + '.json';
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    });
    $('inp-import-json').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0]; if (!f) return;
      if (!requireAdminMode()) { e.target.value = ''; return; }
      var r = new FileReader();
      r.onload = function () {
        try {
          var obj = JSON.parse(String(r.result));
          if (!Array.isArray(obj.tools)) { toast('Invalid Store backup JSON (missing tools array).'); return; }
          if (typeof root.confirm === 'function' && !root.confirm('Import ' + obj.tools.length + ' tools and replace local Store data?')) return;
          var next = { tools: obj.tools.map(function (t) { return schema.createTool(t); }), loans: Array.isArray(obj.loans) ? obj.loans : [], hseGaps: Array.isArray(obj.hseGaps) ? obj.hseGaps : cloneSeedGaps(), historyLog: Array.isArray(obj.historyLog) ? obj.historyLog : [] };
          pushLog(next, 'IMPORT', 'JSON', 'Imported ' + next.tools.length + ' SKUs');
          saveStore(next); publishHolds(next.loans); renderActive(); toast('Imported ' + next.tools.length + ' SKUs.');
        } catch (err) { toast('Failed to parse backup JSON.'); }
      };
      r.readAsText(f); e.target.value = '';
    });

    // Gate-returned pass ACK
    $('dash-gr-tbody').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-ack-pass]');
      if (!btn || !canMutateCatalog()) return;
      var pid = btn.getAttribute('data-ack-pass');
      var br = loadBridge();
      (br.gate_to_store || []).forEach(function (p) { if (p.passId === pid) p.acknowledged = true; });
      br.updatedAt = schema.nowISO();
      storage.set(cfg.STORAGE_KEYS.bridge, br);
      toast('Acknowledged Gate return pass ' + pid);
      renderDashboard(loadStore());
    });

    // Catalog filters & inline edits
    ['cat-q', 'cat-f-cat', 'cat-f-spec', 'cat-f-flag', 'cat-f-site', 'chk-online-imgs'].forEach(function (id) {
      $(id).addEventListener('input', function () { catPage = 1; renderCatalog(loadStore()); });
      $(id).addEventListener('change', function () { catPage = 1; renderCatalog(loadStore()); });
    });
    $('cat-tbody').addEventListener('change', function (e) {
      var qi = e.target.closest('[data-inline-qty]');
      if (!qi || !canMutateCatalog()) return;
      var code = qi.getAttribute('data-inline-qty');
      var st = loadStore();
      var t = st.tools.find(function (x) { return x.toolCode === code; });
      if (!t) return;
      var raw = String(qi.value || '').trim();
      t.qty = raw === '' ? null : Math.max(0, Number(raw) || 0);
      t.updatedAt = schema.nowISO();
      pushLog(st, 'QTY_EDIT', code, 'Qty updated to ' + (t.qty === null ? 'TBD' : t.qty));
      saveStore(st); renderCatalog(st);
      if (t.qty !== null && t.qty < Number(t.issuedQty || 0)) toast('Warning: ' + code + ' qty (' + t.qty + ') is below issued qty (' + t.issuedQty + ').');
      else toast(code + ' qty updated.');
    });
    $('cat-tbody').addEventListener('click', function (e) {
      var ed = e.target.closest('[data-tl-edit]'); if (ed) { openToolModal(ed.getAttribute('data-tl-edit')); return; }
      var qrb = e.target.closest('[data-tl-qr]'); if (qrb) { showSticker(qrb.getAttribute('data-tl-qr')); return; }
      var del = e.target.closest('[data-tl-del]');
      if (del && requireAdminMode()) {
        var code = del.getAttribute('data-tl-del');
        var st = loadStore();
        if (st.loans.some(function (l) { return l.toolCode === code && String(l.status).toUpperCase() !== 'RETURNED'; })) {
          toast('Cannot delete ' + code + ' while active ISSUED loans exist.'); return;
        }
        if (typeof root.confirm === 'function' && !root.confirm('Delete SKU ' + code + ' from catalog?')) return;
        st.tools = st.tools.filter(function (x) { return x.toolCode !== code; });
        pushLog(st, 'TOOL_DEL', code, 'Deleted SKU');
        saveStore(st); renderCatalog(st); toast('Deleted ' + code);
      }
    });
    $('btn-reset-baseline').addEventListener('click', function () {
      if (!requireAdminMode()) return;
      if (typeof root.confirm === 'function' && !root.confirm('Reset Store Catalog to the 261-SKU baseline? Current edits/loans will be replaced.')) return;
      var fresh = { tools: cloneSeedTools(), loans: [], hseGaps: cloneSeedGaps(), historyLog: [] };
      pushLog(fresh, 'RESET_BASELINE', '261', 'Restored baseline 261 SKUs + 9 HSE gaps');
      saveStore(fresh); publishHolds([]); renderActive(); toast('Baseline restored.');
    });

    // Save Tool modal
    $('form-tool').addEventListener('submit', function (e) {
      e.preventDefault();
      if (!canMutateCatalog()) return;
      var st = loadStore();
      var isEdit = $('tl-is-edit').value === '1';
      var cat = $('tl-cat').value;
      var code = isEdit ? $('tl-code').value.trim().toUpperCase() : idgen.nextToolCode(st.tools, cat);
      var prev = isEdit ? st.tools.find(function (x) { return x.toolCode === code; }) : null;
      var rawQty = $('tl-qty').value.trim();
      var rawMin = $('tl-minpar').value.trim();
      var tool = schema.createTool({
        toolCode: code, category: cat, site: $('tl-site').value.trim() || 'JTRWF Project',
        name: $('tl-name').value.trim(), spec: $('tl-spec').value.trim(), uom: $('tl-uom').value,
        qty: rawQty === '' ? null : Number(rawQty), issuedQty: prev ? prev.issuedQty : 0,
        minPar: rawMin === '' ? null : Number(rawMin), bin: $('tl-bin').value.trim(),
        specStatus: $('tl-spec-status').value, buyRent: $('tl-buyrent').value, certReq: $('tl-cert-req').checked,
        tpiAgency: $('tl-tpi-agency').value.trim(), certNo: $('tl-cert-no').value.trim(),
        tpiExpiry: $('tl-tpi-exp').value, calExpiry: $('tl-cal-exp').value,
        certUrl: $('tl-cert-url').value.trim(),
        rfq: { hsn: $('tl-hsn').value.trim(), gstPct: Number($('tl-gst').value || 18), vendorA: Number($('tl-va').value || 0), vendorB: Number($('tl-vb').value || 0), vendorC: Number($('tl-vc').value || 0) },
        rental: { dailyHireRate: Number($('tl-hire-rate').value || 0), hireStartDate: $('tl-hire-start').value },
        imgUrl: prev ? prev.imgUrl : '', notes: $('tl-notes').value.trim(), updatedAt: schema.nowISO()
      });
      var idx = st.tools.findIndex(function (x) { return x.toolCode === code; });
      if (idx >= 0) st.tools[idx] = tool; else st.tools.push(tool);
      pushLog(st, isEdit ? 'TOOL_EDIT' : 'TOOL_ADD', code, tool.name);
      saveStore(st); $('modal-tool').classList.add('hidden'); renderActive(); toast('Saved ' + code);
    });

    // Issue / Loans / Crew Kits / HOLD_EXIT
    $('ln-tool').addEventListener('input', updateLoanToolMeta);
    $('ln-empid').addEventListener('input', function () {
      var id = $('ln-empid').value.trim().toUpperCase();
      var hit = (loadBridge().hr_to_gate || []).find(function (e) { return String(e.empId).toUpperCase() === id; });
      if (hit) {
        if (hit.name && !$('ln-holder').value.trim()) $('ln-holder').value = hit.name;
        if (hit.status && hit.status !== 'ACTIVE') toast('WARNING: ' + hit.empId + ' status is ' + hit.status + '!');
      }
    });
    document.querySelectorAll('[data-kit]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var k = btn.getAttribute('data-kit');
        var kws = (cfg.CREW_KITS && cfg.CREW_KITS[k]) || [];
        var hit = loadStore().tools.find(function (t) {
          var hay = (t.name + ' ' + t.spec).toLowerCase();
          return kws.some(function (kw) { return hay.indexOf(kw) !== -1; });
        });
        if (hit) { $('ln-tool').value = hit.toolCode; updateLoanToolMeta(); toast('Loaded ' + k + ' kit item: ' + hit.toolCode); }
      });
    });
    $('form-loan').addEventListener('submit', function (e) {
      e.preventDefault();
      if (!canMutateCatalog()) return;
      var st = loadStore();
      var code = $('ln-tool').value.trim().toUpperCase();
      var t = st.tools.find(function (x) { return x.toolCode === code; });
      if (!t) { toast('Tool SKU ' + code + ' not found.'); return; }
      var qty = Number($('ln-qty').value);
      if (!(qty > 0)) { toast('Enter a valid qty > 0.'); return; }
      var av = schema.availQty(t);
      if (av !== null && qty > av) { toast('Insufficient stock! Only ' + av + ' ' + t.uom + ' available.'); return; }
      // Check HR Bridge status before issuing to an employee (D-06)
      var empIdCheck = $('ln-empid').value.trim().toUpperCase();
      if (empIdCheck) {
        var empHit = (loadBridge().hr_to_gate || []).find(function (x) { return String(x.empId).toUpperCase() === empIdCheck; });
        if (empHit && empHit.status === 'EXITED') {
          if (viewMode !== 'admin') { toast('BLOCKED: ' + empIdCheck + ' is EXITED in HR roster. Admin override required.'); return; }
          if (typeof root.confirm === 'function' && !root.confirm('WARNING: ' + empIdCheck + ' is marked EXITED. Override and issue tool anyway?')) return;
          pushLog(st, 'EXITED_OVERRIDE', code, 'Admin issued to EXITED worker ' + empIdCheck);
        } else if (empHit && empHit.status === 'ON_HOLD') {
          toast('Notice: ' + empIdCheck + ' is currently ON_HOLD in HR.');
        }
      }
      // Safety Lock for expired TPI/Calibration!
      if (schema.getTpiState(t, schema.todayISO()) === 'expired') {
        if (viewMode !== 'admin') { toast('SAFETY LOCK: ' + code + ' TPI/Calibration is EXPIRED. Admin override required.'); return; }
        if (typeof root.confirm === 'function' && !root.confirm('WARNING: ' + code + ' has an EXPIRED TPI/Cal certificate. Override Safety Lock and issue anyway?')) return;
        pushLog(st, 'SAFETY_OVERRIDE', code, 'Admin overrode expired TPI/Cal lock');
      }
      var sigUrl = sigDirty ? $('sig-canvas').toDataURL('image/jpeg', 0.65) : '';
      var loan = schema.createCustodyLoan({
        loanId: 'LN-' + Date.now(), toolCode: code, toolName: t.name, qty: qty,
        empId: $('ln-empid').value.trim().toUpperCase(), holderName: $('ln-holder').value.trim(),
        site: $('ln-site').value.trim() || 'JTRWF Project', zone: $('ln-zone').value.trim(),
        issuedAt: schema.todayISO(), dueDate: $('ln-due').value, status: 'ISSUED', sigUrl: sigUrl
      });
      st.loans.push(loan);
      t.issuedQty = Number(t.issuedQty || 0) + qty;
      t.updatedAt = schema.nowISO();
      pushLog(st, 'ISSUE', code, qty + ' ' + t.uom + ' -> ' + loan.holderName + (loan.empId ? ' (' + loan.empId + ')' : ''));
      if ($('ln-make-pass').checked) {
        var br = loadBridge();
        br.store_to_gate = br.store_to_gate || [];
        var passId = 'GP-' + Date.now().toString().slice(-6);
        br.store_to_gate.push({ passId: passId, toolCode: code, toolName: t.name, qty: qty, issuedTo: loan.holderName, status: 'PENDING_GATE', createdAt: schema.nowISO() });
        br.updatedAt = schema.nowISO();
        storage.set(cfg.STORAGE_KEYS.bridge, br);
      }
      saveStore(st);
      publishHolds(st.loans);
      e.target.reset();
      $('ln-site').value = 'JTRWF Project';
      if (sigCtx) { sigCtx.clearRect(0, 0, $('sig-canvas').width, $('sig-canvas').height); sigDirty = false; }
      $('ln-tool-meta').classList.add('hidden');
      renderIssue(st);
      toast('Issued ' + code + ' — HOLD_EXIT updated.');
    });
    $('ln-filter').addEventListener('change', function () { renderIssue(loadStore()); });
    $('loans-tbody').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-ln-ret]');
      if (!btn || !canMutateCatalog()) return;
      var lid = btn.getAttribute('data-ln-ret');
      var st = loadStore();
      var l = st.loans.find(function (x) { return x.loanId === lid; });
      if (!l || String(l.status).toUpperCase() === 'RETURNED') return;
      l.status = 'RETURNED';
      l.returnedAt = schema.todayISO();
      l.updatedAt = schema.nowISO();
      var t = st.tools.find(function (x) { return x.toolCode === l.toolCode; });
      if (t) { t.issuedQty = Math.max(0, Number(t.issuedQty || 0) - Number(l.qty || 0)); t.updatedAt = schema.nowISO(); }
      pushLog(st, 'RETURN', l.toolCode, 'Returned ' + l.qty + ' from ' + l.holderName);
      saveStore(st);
      publishHolds(st.loans);
      renderIssue(st);
      toast('Returned ' + l.toolCode + ' — HOLD_EXIT refreshed.');
    });
    $('btn-loans-csv').addEventListener('click', function () {
      var st = loadStore();
      csv.downloadCSV('BALSONS_v2027_Custody_Loans_' + schema.todayISO() + '.csv',
        ['LoanId', 'ToolCode', 'ToolName', 'Qty', 'EmpId', 'Holder', 'Site', 'Zone', 'IssuedAt', 'DueDate', 'Status', 'ReturnedAt'],
        st.loans.map(function (l) { return [l.loanId, l.toolCode, l.toolName, l.qty, l.empId, l.holderName, l.site, l.zone, l.issuedAt, l.dueDate, l.status, l.returnedAt]; }));
    });

    // Compliance events
    $('comp-filter').addEventListener('change', function () { renderCompliance(loadStore()); });
    $('comp-tbody').addEventListener('click', function (e) { var b = e.target.closest('[data-tl-edit]'); if (b) openToolModal(b.getAttribute('data-tl-edit')); });
    $('rent-tbody').addEventListener('click', function (e) { var b = e.target.closest('[data-tl-edit]'); if (b) openToolModal(b.getAttribute('data-tl-edit')); });

    // RFQ inline edits, PDF & CSV
    $('rfq-filter').addEventListener('change', function () { rfqPage = 1; renderRfq(loadStore()); });
    $('rfq-tbody').addEventListener('change', function (e) {
      var inp = e.target.closest('[data-rfq-code]');
      if (!inp) return;
      var code = inp.getAttribute('data-rfq-code');
      var f = inp.getAttribute('data-rfq-f');
      var st = loadStore();
      var t = st.tools.find(function (x) { return x.toolCode === code; });
      if (!t) return;
      t.rfq = t.rfq || { hsn: '', gstPct: 18, vendorA: 0, vendorB: 0, vendorC: 0, l1: 0 };
      t.rfq[f] = (f === 'hsn') ? inp.value.trim() : Math.max(0, Number(inp.value) || 0);
      t.rfq.l1 = schema.computeL1Rate(t.rfq);
      t.updatedAt = schema.nowISO();
      saveStore(st); renderRfq(st);
    });
    $('btn-rfq-print').addEventListener('click', function () { printRfqPdf(loadStore()); });
    $('btn-rfq-csv').addEventListener('click', function () {
      var st = loadStore();
      csv.downloadCSV('BALSONS_v2027_RFQ_' + schema.todayISO() + '.csv',
        ['ToolCode', 'Name', 'Qty', 'UOM', 'HSN', 'VendorA', 'VendorB', 'VendorC', 'L1Rate', 'GSTPct', 'L1TotalInclGST'],
        st.tools.map(function (t) {
          var r = t.rfq || {}; var l1 = schema.computeL1Rate(r); var g = r.gstPct != null ? Number(r.gstPct) : 18;
          var q = t.qty !== null ? Number(t.qty) : 0;
          return [t.toolCode, t.name, t.qty === null ? 'TBD' : t.qty, t.uom, r.hsn || '', r.vendorA || 0, r.vendorB || 0, r.vendorC || 0, l1, g, Number((l1 * q * (1 + g / 100)).toFixed(2))];
        }));
    });

    // HSE Gaps & Reorder Indent
    $('hse-tbody').addEventListener('change', function (e) {
      var sel = e.target.closest('[data-hse-status]');
      if (!sel || !canMutateCatalog()) return;
      var st = loadStore();
      var g = st.hseGaps.find(function (x) { return x.gapId === sel.getAttribute('data-hse-status'); });
      if (!g) return;
      g.status = sel.value; g.updatedAt = schema.nowISO();
      pushLog(st, 'HSE_STATUS', g.gapId, 'Status -> ' + g.status);
      saveStore(st); renderHse(st);
    });
    $('hse-tbody').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-hse-promote]');
      if (!btn || !canMutateCatalog()) return;
      var st = loadStore();
      var g = st.hseGaps.find(function (x) { return x.gapId === btn.getAttribute('data-hse-promote'); });
      if (!g || g.promotedCode) return;
      var newCode = idgen.nextToolCode(st.tools, 'Safety & PPE');
      st.tools.push(schema.createTool({
        toolCode: newCode, category: 'Safety & PPE', name: g.item, spec: g.spec, uom: g.uom || 'EA',
        qty: null, specStatus: 'Complete', buyRent: 'Buy', certReq: false,
        notes: 'Promoted from ' + g.gapId + ' (' + g.trigger + ')', updatedAt: schema.nowISO()
      }));
      g.promotedCode = newCode; g.status = 'ORDERED'; g.updatedAt = schema.nowISO();
      pushLog(st, 'HSE_PROMOTE', newCode, 'Promoted ' + g.gapId + ' -> ' + newCode);
      saveStore(st); renderHse(st); toast('Promoted ' + g.gapId + ' to Catalog as ' + newCode + ' (Qty TBD).');
    });
    $('btn-ind-print').addEventListener('click', function () {
      var low = getLowStock(loadStore());
      if (!low.length) { toast('No low-stock items to print.'); return; }
      $('print-surface').innerHTML = '<div style="font-family:Inter,sans-serif;"><h2>BALSONS Store Reorder Indent — ' + schema.todayISO() + '</h2>' +
        '<table border="1" cellpadding="5" style="width:100%;border-collapse:collapse;font-size:11px;"><thead><tr><th>Code</th><th>Item</th><th>Avail</th><th>Min Par</th><th>Order Qty</th></tr></thead><tbody>' +
        low.map(function (t) { var av = schema.availQty(t) || 0; return '<tr><td class="mono">' + schema.esc(t.toolCode) + '</td><td>' + schema.esc(t.name) + '</td><td>' + av + '</td><td>' + schema.esc(t.minPar) + '</td><td>' + Math.max(1, Number(t.minPar) * 2 - av) + '</td></tr>'; }).join('') +
        '</tbody></table></div>';
      setTimeout(function () { root.print(); }, 150);
    });
    $('btn-ind-csv').addEventListener('click', function () {
      var low = getLowStock(loadStore());
      csv.downloadCSV('BALSONS_v2027_Reorder_Indent_' + schema.todayISO() + '.csv',
        ['ToolCode', 'Name', 'Avail', 'MinPar', 'OrderQty', 'UOM'],
        low.map(function (t) { var av = schema.availQty(t) || 0; return [t.toolCode, t.name, av, t.minPar, Math.max(1, Number(t.minPar) * 2 - av), t.uom]; }));
    });

    // Sync (timestamp merge via store-db)
    $('btn-sync-store').addEventListener('click', async function () {
      var appCfg = storage.get(cfg.STORAGE_KEYS.config, {}) || {};
      var ep = (appCfg.endpoints && appCfg.endpoints.store) || '';
      if (!ep) { toast('Set Store DB Web App URL in Admin first.'); return; }
      var btn = $('btn-sync-store'); btn.disabled = true;
      try {
        var res = await sync.postJSON(ep, { action: 'syncMerge', data: loadStore() }, { target: 'store', queueIfOffline: true });
        if (res && res.ok && Array.isArray(res.tools)) {
          var merged = { tools: res.tools, loans: res.loans || [], hseGaps: res.hseGaps || [], historyLog: res.historyLog || [] };
          saveStore(merged); publishHolds(merged.loans); renderActive(); toast('Store synced & merged (' + merged.tools.length + ' SKUs)!');
        } else if (res && res.queued) {
          toast('Offline — Store sync queued.');
        } else {
          toast((res && res.error) || 'Store sync failed.');
        }
      } finally { btn.disabled = false; }
    });

    // Sticker print
    $('btn-stk-print').addEventListener('click', function () { if (stkTool) printQrSheet([stkTool]); });

    // QR Modal
    var openQr = function () { $('qr-result').classList.add('hidden'); $('modal-qr').classList.remove('hidden'); };
    $('btn-open-qr').addEventListener('click', openQr);
    $('btn-issue-qr').addEventListener('click', openQr);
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
