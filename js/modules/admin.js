/* BALSONS Enterprise Command Portal v2027 — Admin Command Center Controller (Phase 3)
 * Features:
 *   - Strict Admin guard (redirects immediately to ./index.html if unauthenticated/expired)
 *   - Honest live KPIs directly from canonical balsons_v27_* stores (never masks 0!)
 *   - 4-Seat User Manager (strictly 1 seat/dept: admin, hr, gate, store; 6-Digit PIN only)
 *   - Fresh DB URLs, per-dept SYNC_TOKEN, idleMinutes policy, Audit Chain verify, Digest, Backup
 *   - 11-category Vault Doc Registry with sanitizeUrl() protection
 */
(function (root) {
  'use strict';

  var cfg = root.BHLS.config;
  var schema = root.BHLS.schema;
  var storage = root.BHLS.storage;
  var auth = root.BHLS.auth.createAuthService(storage);
  var sync = root.BHLS.sync.createSyncClient({ store: storage });
  var csv = root.BHLS.csv;
  var dossier = root.BHLS.dossier;

  // Enforce Admin-only access immediately
  var guard = auth.guardPage('admin', root.location.pathname);
  if (!guard.allowed) {
    root.location.replace(guard.redirect);
    return;
  }
  var session = guard.session;

  function $(id) { return document.getElementById(id); }

  function toast(msg) {
    var old = $('adm-toast');
    if (old) old.remove();
    var el = document.createElement('div');
    el.id = 'adm-toast';
    el.className = 'toast';
    el.textContent = String(msg);
    document.body.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.remove(); }, 2800);
  }

  function loadAppCfg() {
    return storage.get(cfg.STORAGE_KEYS.config, {
      endpoints: { admin: '', hr: '', gate: '', store: '' },
      syncTokens: { admin: '', hr: '', gate: '', store: '' },
      idleMinutes: cfg.SECURITY.defaultIdleMinutes,
      vaults: JSON.parse(JSON.stringify(cfg.VAULT_SCHEMA))
    });
  }

  function saveAppCfg(nextCfg) {
    return storage.set(cfg.STORAGE_KEYS.config, nextCfg);
  }

  function loadAdminDB() {
    return storage.get(cfg.STORAGE_KEYS.admin, storage.defaults.admin());
  }

  function pushLocalAudit(action, detail) {
    var adm = loadAdminDB();
    adm.audit = Array.isArray(adm.audit) ? adm.audit : [];
    adm.audit.unshift({ t: schema.nowISO(), username: session.username, role: session.role, action: action, detail: String(detail || '') });
    if (adm.audit.length > 500) adm.audit.length = 500;
    var sr = storage.set(cfg.STORAGE_KEYS.admin, adm);
    if (!sr.ok) toast(sr.error || 'Storage full — export backup.');
  }

  function isValidHttpsUrl(url) {
    if (!url) return true;
    return /^https:\/\/[^\s]+$/i.test(String(url).trim());
  }

  // ---------- Panel Navigation ----------
  function switchPanel(panelId) {
    document.querySelectorAll('.adm-panel').forEach(function (p) {
      p.classList.toggle('hidden', p.id !== panelId);
    });
    document.querySelectorAll('[data-adm-panel]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-adm-panel') === panelId);
    });
    document.querySelectorAll('.nav-dd.open').forEach(function (d) { d.classList.remove('open'); });
    if (panelId === 'p-admin-dossier') dossier.refresh();
    if (panelId === 'p-admin-users') renderUsersAndSecurity();
    if (panelId === 'p-vault') renderVaultPanel();
    if (panelId === 'p-admin-dash') renderDashboard();
  }

  // ---------- Honest Live KPIs & Radar ----------
  function renderDashboard() {
    var hr = storage.get(cfg.STORAGE_KEYS.hr, storage.defaults.hr());
    var gate = storage.get(cfg.STORAGE_KEYS.gate, storage.defaults.gate());
    var storeDB = storage.get(cfg.STORAGE_KEYS.store, storage.defaults.store());
    var adm = loadAdminDB();
    var appCfg = loadAppCfg();

    var empCount = (hr.employees || []).length;
    var openChl = (gate.challans || []).filter(function (c) {
      return c && c.type !== 'Non-Returnable' && String(c.status || '').toUpperCase() !== 'CLOSED';
    }).length;
    var totalStock = (storeDB.tools || []).reduce(function (sum, t) {
      return sum + (t && t.qty != null ? Number(t.qty) || 0 : 0);
    }, 0);
    var radar = schema.computeExpiryRadar(schema.todayISO(), {
      employees: hr.employees || [],
      challans: gate.challans || [],
      inward: gate.inward || [],
      tools: storeDB.tools || []
    });
    var alertTotal = radar.expired.length + radar.d7.length + radar.d15.length + radar.d30.length;

    $('kpi-emp').textContent = String(empCount);
    $('kpi-chl').textContent = String(openChl);
    $('kpi-store').textContent = String(totalStock % 1 ? totalStock.toFixed(1) : totalStock);
    $('kpi-alerts').textContent = String(alertTotal);
    $('kpi-alerts-sub').textContent = radar.expired.length + ' expired · ' + radar.d7.length + ' ≤7d · ' + radar.d15.length + ' ≤15d · ' + radar.d30.length + ' ≤30d';

    $('lc-hr').textContent = String(empCount);
    $('lc-gate').textContent = String(openChl);
    $('lc-store').textContent = String((storeDB.tools || []).length) + ' SKUs';

    // Update Vault links only when configured
    ['hr', 'gate', 'store'].forEach(function (rk) {
      var lnk = $('vlnk-' + rk);
      var url = schema.sanitizeUrl(appCfg.vaults && appCfg.vaults[rk] && appCfg.vaults[rk].url);
      if (!lnk) return;
      if (url) {
        lnk.href = url;
        lnk.classList.remove('hidden');
      } else {
        lnk.classList.add('hidden');
      }
    });

    // DB Status Matrix
    var queueLen = sync.getQueue().length;
    $('adm-db-matrix').innerHTML = [
      ['admin', 'Admin Master DB', 'Users, Policy, Audit, Bridge'],
      ['hr', 'HR Manager DB', 'Employees, Payroll, Locks'],
      ['gate', 'Main Gate DB', 'Movements & Challan v4'],
      ['store', 'Store Manager DB', 'Tools, Loans, HSE, RFQ']
    ].map(function (m) {
      var url = (appCfg.endpoints && appCfg.endpoints[m[0]]) || '';
      var ok = /^https:\/\//i.test(url);
      var st = (adm.dbStatus && adm.dbStatus[m[0]]) || 'Local only';
      return '<div class="kpi ' + (ok ? 'ok' : 'warn') + '">' +
        '<div class="lbl">' + schema.esc(m[1]) + '</div>' +
        '<div style="font-size:12px;font-weight:700;margin:4px 0;">' + schema.esc(m[2]) + '</div>' +
        '<span class="badge ' + (ok ? 'b-ok' : 'b-warn') + '">' + (ok ? 'Endpoint Linked' : 'Local Only') + '</span>' +
        '<div class="sub">' + schema.esc(st) + (m[0] === 'admin' && queueLen ? ' · ' + queueLen + ' queued' : '') + '</div>' +
      '</div>';
    }).join('');

    // Expiry Radar top 8
    var urgent = radar.expired.concat(radar.d7, radar.d15, radar.d30).slice(0, 8);
    $('adm-radar-body').innerHTML = urgent.length
      ? urgent.map(function (it) {
          var b = it.daysLeft < 0 ? 'b-bad' : (it.daysLeft <= 7 ? 'b-bad' : 'b-warn');
          var txt = it.daysLeft < 0 ? ('EXPIRED ' + Math.abs(it.daysLeft) + 'd') : (it.daysLeft + 'd left');
          return '<tr><td><span class="badge b-teal">' + schema.esc(it.module) + '</span></td>' +
            '<td class="mono">' + schema.esc(it.ref) + '</td>' +
            '<td>' + schema.esc(it.label) + '</td>' +
            '<td class="mono">' + schema.esc(it.dueDate) + '</td>' +
            '<td><span class="badge ' + b + '">' + schema.esc(txt) + '</span></td></tr>';
        }).join('')
      : '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:16px;">No expired or ≤30-day alerts across HR, Gate, or Store.</td></tr>';

    // Audit preview
    $('adm-audit-preview').innerHTML = (adm.audit || []).slice(0, 10).map(function (a) {
      return '<tr><td class="mono" style="white-space:nowrap;">' + schema.esc(String(a.t || '').replace('T', ' ').slice(0, 19)) + '</td>' +
        '<td class="mono">' + schema.esc(a.username || '-') + '</td>' +
        '<td><span class="badge b-info">' + schema.esc(a.action || '') + '</span></td>' +
        '<td>' + schema.esc(a.detail || '') + '</td></tr>';
    }).join('') || '<tr><td colspan="4" style="text-align:center;color:var(--text-muted);padding:14px;">No audit events yet.</td></tr>';
  }

  // ---------- 4-Seat User Manager & Security Policy ----------
  function renderUsersAndSecurity() {
    var users = auth.listUsersPublic(session);
    var byRole = {};
    users.forEach(function (u) { byRole[u.role] = u; });

    $('adm-seats-grid').innerHTML = cfg.ROLES.map(function (role) {
      var u = byRole[role];
      var isAdm = role === 'admin';
      return '<form class="card adm-seat-form" data-seat-role="' + role + '" style="display:flex;flex-direction:column;gap:8px;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;">' +
          '<h3 style="margin:0;">' + schema.esc(cfg.ROLE_LABELS[role]) + ' Seat</h3>' +
          '<span class="badge ' + (u ? (u.active ? 'b-ok' : 'b-bad') : 'b-warn') + '">' + (u ? (u.active ? 'ACTIVE' : 'DISABLED') : 'UNSET') + '</span>' +
        '</div>' +
        '<div class="fg"><label>Username (3-32 chars)</label><input type="text" name="username" required minlength="3" maxlength="32" value="' + schema.esc(u ? u.username : '') + '" placeholder="e.g. ' + role + '.manager" autocomplete="off" /></div>' +
        '<div class="fg"><label>Display Name</label><input type="text" name="displayName" value="' + schema.esc(u ? u.displayName : cfg.ROLE_LABELS[role]) + '" /></div>' +
        '<div class="fg"><label>' + (u ? 'New 6-Digit PIN (leave blank to keep)' : '6-Digit PIN (required)') + '</label><input type="password" name="pin6" inputmode="numeric" maxlength="6" pattern="\\d{6}" placeholder="6 digits only" autocomplete="new-password" /></div>' +
        '<label style="display:flex;align-items:center;gap:6px;font-size:12px;font-weight:700;"><input type="checkbox" name="active" style="width:auto;"' + ((!u || u.active) ? ' checked' : '') + (isAdm ? ' disabled' : '') + ' /> Account Active</label>' +
        '<button type="submit" class="btn btn-primary btn-sm">Save ' + schema.esc(role.toUpperCase()) + ' Seat</button>' +
      '</form>';
    }).join('');

    document.querySelectorAll('.adm-seat-form').forEach(function (form) {
      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        var role = form.getAttribute('data-seat-role');
        var username = form.username.value.trim();
        var displayName = form.displayName.value.trim();
        var pin6 = form.pin6.value.trim();
        var active = role === 'admin' ? true : form.active.checked;

        if (pin6 && !schema.isValidPin6(pin6)) {
          toast('PIN must be strictly 6 digits (0-9). 4-digit PINs are rejected.');
          return;
        }
        var res = await auth.upsertDepartmentUser(session, { role: role, username: username, displayName: displayName, pin6: pin6, active: active });
        if (!res.ok) { toast(res.error); return; }

        // Mirror to Admin Master DB when connected
        var appCfg = loadAppCfg();
        if (appCfg.endpoints && appCfg.endpoints.admin && session.serverToken) {
          var srv = await sync.postJSON(appCfg.endpoints.admin, {
            action: 'upsertUser', role: role, username: username, displayName: displayName, pin6: pin6, active: active
          }, { target: 'admin' });
          if (!srv.ok) toast('Saved locally; server sync warning: ' + (srv.error || 'failed'));
        }
        if (role === 'admin' && res.user.username !== session.username) {
          session.username = res.user.username;
          storage.set(cfg.STORAGE_KEYS.session, session);
          $('hdr-user').textContent = session.username;
        }
        toast(role.toUpperCase() + ' seat saved (' + res.user.username + ').');
        renderUsersAndSecurity();
        renderDashboard();
      });
    });

    // Load policy & endpoints
    var appCfg = loadAppCfg();
    $('cfg-idle').value = String(appCfg.idleMinutes || cfg.SECURITY.defaultIdleMinutes);
    cfg.ROLES.forEach(function (r) {
      $('url-' + r).value = (appCfg.endpoints && appCfg.endpoints[r]) || '';
      $('tok-' + r).value = (appCfg.syncTokens && appCfg.syncTokens[r]) || '';
    });

    // Show fresh Drive Vault folder IDs for easy paste into hr-db / gate-db / store-db Script Properties
    var vWrap = $('adm-vault-ids-wrap');
    var vBody = $('adm-vault-ids');
    if (vWrap && vBody) {
      var vRows = cfg.ROLES.filter(function (rk) {
        return appCfg.vaults && appCfg.vaults[rk] && appCfg.vaults[rk].folderId;
      });
      if (vRows.length) {
        vBody.innerHTML = vRows.map(function (rk) {
          var v = appCfg.vaults[rk];
          var url = schema.sanitizeUrl(v.url);
          var propName = rk === 'admin'
            ? 'admin-db: VAULT_ADMIN_ID'
            : ('admin-db: VAULT_' + rk.toUpperCase() + '_ID · ' + rk + '-db: ' + rk.toUpperCase() + '_VAULT_FOLDER_ID');
          return '<tr><td><strong>' + schema.esc(cfg.ROLE_LABELS[rk]) + '</strong><div style="font-size:10.5px;color:var(--text-muted);">' + schema.esc(propName) + '</div></td>' +
            '<td class="mono" style="font-weight:700;user-select:all;">' + schema.esc(v.folderId) + '</td>' +
            '<td>' + (url ? '<a class="btn btn-sm" href="' + schema.esc(url) + '" target="_blank" rel="noopener noreferrer">Open</a>' : '—') + '</td></tr>';
        }).join('');
        vWrap.classList.remove('hidden');
      } else {
        vWrap.classList.add('hidden');
      }
    }

    var adm = loadAdminDB();
    $('adm-audit-full').innerHTML = (adm.audit || []).map(function (a) {
      return '<tr><td class="mono" style="white-space:nowrap;">' + schema.esc(String(a.t || '').replace('T', ' ').slice(0, 19)) + '</td>' +
        '<td class="mono">' + schema.esc(a.username || '-') + '</td>' +
        '<td>' + schema.esc(a.role || '-') + '</td>' +
        '<td><span class="badge b-info">' + schema.esc(a.action || '') + '</span></td>' +
        '<td>' + schema.esc(a.detail || '') + '</td></tr>';
    }).join('') || '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:14px;">Empty</td></tr>';
  }

  // ---------- Document Vault Registry (11 Categories) ----------
  function renderVaultPanel() {
    var catSel = $('vd-cat');
    if (catSel && !catSel.options.length) {
      catSel.innerHTML = cfg.VAULT_CATEGORIES.map(function (c) {
        return '<option value="' + schema.esc(c) + '">' + schema.esc(c) + '</option>';
      }).join('');
    }
    var adm = loadAdminDB();
    var q = ($('vd-search').value || '').trim().toLowerCase();
    var fm = $('vd-filter-mod').value;
    var docs = (adm.vaultDocs || []).filter(function (d) {
      if (fm && d.mod !== fm) return false;
      if (q && (d.title + ' ' + d.ref + ' ' + d.category).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    $('vd-tbody').innerHTML = docs.length ? docs.map(function (d) {
      var safe = schema.sanitizeUrl(d.url);
      var days = schema.daysUntil(d.expiry);
      var badge = days === null ? '<span class="badge b-gray">N/A</span>'
        : days < 0 ? '<span class="badge b-bad">EXPIRED</span>'
        : days <= 30 ? '<span class="badge b-warn">' + days + 'd left</span>'
        : '<span class="badge b-ok">Valid</span>';
      return '<tr><td><span class="badge b-teal">' + schema.esc(d.mod) + '</span></td>' +
        '<td><strong>' + schema.esc(d.title) + '</strong><div style="font-size:11px;color:var(--text-muted);">' + schema.esc(d.category) + '</div></td>' +
        '<td class="mono">' + schema.esc(d.ref || '-') + '</td>' +
        '<td>' + badge + '</td>' +
        '<td class="btn-row">' + (safe ? '<a class="btn btn-sm" href="' + schema.esc(safe) + '" target="_blank" rel="noopener noreferrer">Open</a>' : '') +
        '<button type="button" class="btn btn-sm btn-danger" data-vd-del="' + schema.esc(d.id) + '">Del</button></td></tr>';
    }).join('') : '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:16px;">No vault document records yet.</td></tr>';
  }

  // ---------- Global Instant 360° Search ----------
  function bindGlobalSearch() {
    var inp = $('adm-gsearch');
    var resBox = $('adm-gsearch-res');
    if (!inp || !resBox) return;
    var timer = null;
    inp.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        var q = inp.value.trim().toLowerCase();
        if (!q) { resBox.classList.add('hidden'); return; }
        var recs = dossier.buildRecords();
        var hits = recs.filter(function (r) { return r.searchText.indexOf(q) !== -1; }).slice(0, 10);
        resBox.innerHTML = hits.length
          ? hits.map(function (r) {
              return '<button type="button" class="nav-dd-item" data-gs-uid="' + schema.esc(r.uid) + '">' +
                '<span><strong>' + schema.esc(r.title) + '</strong> <span class="mono" style="color:var(--text-muted);font-size:11px;">(' + schema.esc(r.id) + ')</span></span>' +
                '<span class="badge b-teal">' + schema.esc(r.typeLabel) + '</span></button>';
            }).join('')
          : '<div style="padding:10px;font-size:12px;color:var(--text-muted);">No matching record found.</div>';
        resBox.classList.remove('hidden');
      }, 90);
    });
    resBox.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-gs-uid]');
      if (!btn) return;
      resBox.classList.add('hidden');
      inp.value = '';
      dossier.buildRecords();
      dossier.openDrawer(btn.getAttribute('data-gs-uid'));
    });
    document.addEventListener('click', function (e) {
      if (!e.target.closest('#gsearch-wrap')) resBox.classList.add('hidden');
    });
  }

  // ---------- Idle Auto-Lock Timer ----------
  function startIdleWatcher() {
    var updateUI = function () {
      var s = auth.getSession();
      if (!s) { root.location.replace('./index.html'); return; }
      var idleMs = Math.max(2, Math.min(120, Number(s.idleMinutes || 15))) * 60000;
      var remSec = Math.max(0, Math.round((s.lastActive + idleMs - Date.now()) / 1000));
      var mm = String(Math.floor(remSec / 60)).padStart(2, '0');
      var ss = String(remSec % 60).padStart(2, '0');
      $('hdr-idle').textContent = 'Auto-lock ' + mm + ':' + ss;
      if (remSec <= 0) {
        auth.logout();
        root.location.replace('./index.html');
      }
    };
    var lastTouchMs = Date.now();
    ['click', 'keydown', 'touchstart'].forEach(function (ev) {
      document.addEventListener(ev, function () {
        var now = Date.now();
        if (now - lastTouchMs < 5000) return; // Throttle localStorage writes to every 5s
        lastTouchMs = now;
        var next = auth.touchSession(now);
        if (!next) root.location.replace('./index.html');
      }, { passive: true });
    });
    // Live cross-tab KPI sync when HR / Gate / Store update in another tab
    root.addEventListener('storage', function (e) {
      if (e && e.key && (e.key === cfg.STORAGE_KEYS.hr || e.key === cfg.STORAGE_KEYS.gate || e.key === cfg.STORAGE_KEYS.store || e.key === cfg.STORAGE_KEYS.bridge)) {
        renderDashboard();
      }
    });
    updateUI();
    setInterval(updateUI, 1000);
  }

  // ---------- Init ----------
  document.addEventListener('DOMContentLoaded', function () {
    $('hdr-user').textContent = session.username;

    // Dropdown toggles
    document.querySelectorAll('.nav-dd > button').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var dd = btn.parentElement;
        var wasOpen = dd.classList.contains('open');
        document.querySelectorAll('.nav-dd.open').forEach(function (d) { d.classList.remove('open'); });
        if (!wasOpen) dd.classList.add('open');
      });
    });
    document.addEventListener('click', function (e) {
      if (!e.target.closest('.nav-dd')) document.querySelectorAll('.nav-dd.open').forEach(function (d) { d.classList.remove('open'); });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        document.querySelectorAll('.nav-dd.open').forEach(function (d) { d.classList.remove('open'); });
        dossier.closeDrawer();
      }
    });

    document.querySelectorAll('[data-adm-panel]').forEach(function (b) {
      b.addEventListener('click', function () { switchPanel(b.getAttribute('data-adm-panel')); });
    });

    // Handle internal panel anchors inside the 360° Dossier drawer (e.g. #p-admin-users)
    var drBg = $('dos-drawer-bg');
    if (drBg) drBg.addEventListener('click', function (e) {
      var a = e.target.closest('a[href^="#p-admin-"]');
      if (!a) return;
      e.preventDefault();
      var target = a.getAttribute('href').slice(1);
      dossier.closeDrawer();
      switchPanel(target);
    });

    $('btn-lock').addEventListener('click', async function () {
      await auth.logoutServer(sync);
      root.location.replace('./index.html');
    });
    $('btn-refresh').addEventListener('click', function () {
      renderDashboard();
      toast('KPIs refreshed');
    });

    // Save endpoints & idle policy (strictly validates https:// Web App URLs)
    $('form-endpoints').addEventListener('submit', async function (e) {
      e.preventDefault();
      var appCfg = loadAppCfg();
      var nextEndpoints = {};
      var nextTokens = {};
      for (var i = 0; i < cfg.ROLES.length; i++) {
        var r = cfg.ROLES[i];
        var u = $('url-' + r).value.trim();
        if (!isValidHttpsUrl(u)) {
          toast(r.toUpperCase() + ' Web App URL must start with https://');
          return;
        }
        nextEndpoints[r] = u;
        nextTokens[r] = $('tok-' + r).value.trim();
      }
      var idle = Math.max(cfg.SECURITY.minIdleMinutes, Math.min(cfg.SECURITY.maxIdleMinutes, Number($('cfg-idle').value) || 15));
      appCfg.idleMinutes = idle;
      appCfg.endpoints = nextEndpoints;
      appCfg.syncTokens = nextTokens;
      var saved = saveAppCfg(appCfg);
      if (!saved.ok) { toast(saved.error || 'Could not save config.'); return; }
      session.idleMinutes = idle;
      storage.set(cfg.STORAGE_KEYS.session, session);
      pushLocalAudit('POLICY_UPDATED', 'idleMinutes=' + idle);
      if (appCfg.endpoints.admin && session.serverToken) {
        var srv = await sync.postJSON(appCfg.endpoints.admin, {
          action: 'savePolicy',
          idleMinutes: idle,
          endpoints: { hr: nextEndpoints.hr, gate: nextEndpoints.gate, store: nextEndpoints.store }
        }, { target: 'admin' });
        if (!srv.ok) {
          toast('Saved locally; server policy error: ' + (srv.error || 'failed'));
          renderDashboard();
          return;
        }
      }
      renderDashboard();
      toast('Policy & endpoints saved (idle=' + idle + 'm).');
    });

    // Connect or bootstrap Admin account on a fresh Admin Master DB Apps Script
    $('btn-server-init-admin').addEventListener('click', async function () {
      var appCfg = loadAppCfg();
      if (!appCfg.endpoints.admin) { toast('Save Admin Master DB https:// URL first.'); return; }
      var health = await sync.getJSON(appCfg.endpoints.admin, { action: 'health' }, { includeAuth: false });
      if (!health || !health.ok) { toast((health && health.error) || 'Could not reach Admin server.'); return; }
      var pin6 = root.prompt('Enter your 6-digit Admin PIN to ' + (health.needsSetup ? 'initialize' : 'authenticate') + ' "' + session.username + '" on the server:');
      if (!pin6) return;
      if (!schema.isValidPin6(pin6)) { toast('PIN must be strictly 6 digits (0-9).'); return; }
      if (health.needsSetup) {
        var initRes = await sync.postJSON(appCfg.endpoints.admin, {
          action: 'setupInitialAdmin', username: session.username, displayName: session.displayName, pin6: pin6
        }, { target: 'admin' });
        if (!initRes || !initRes.ok) { toast((initRes && initRes.error) || 'Server setup failed.'); return; }
      }
      var lg = await sync.postJSON(appCfg.endpoints.admin, { action: 'login', username: session.username, pin6: pin6 }, { target: 'admin' });
      if (!lg || !lg.ok || !lg.serverToken) { toast((lg && lg.error) || 'Server login failed.'); return; }
      session.serverToken = lg.serverToken;
      session.authMode = 'server';
      session.idleMinutes = Number(lg.idleMinutes || session.idleMinutes || 15);
      storage.set(cfg.STORAGE_KEYS.session, session);
      pushLocalAudit('SERVER_CONNECTED', 'Acquired serverToken for ' + session.username);
      renderDashboard();
      toast('Connected! Admin authenticated on server.');
    });

    // Server actions
    $('btn-setup-vaults').addEventListener('click', async function () {
      var appCfg = loadAppCfg();
      if (!appCfg.endpoints.admin) { toast('Save Admin DB Web App URL first.'); return; }
      var res = await sync.postJSON(appCfg.endpoints.admin, { action: 'setupFreshEnvironment' }, { target: 'admin' });
      if (res && res.ok && res.vaults) {
        appCfg.vaults = res.vaults;
        saveAppCfg(appCfg);
        pushLocalAudit('FRESH_ENV_SETUP', 'Linked 4 fresh v2027 Drive Vaults');
        renderDashboard();
        renderUsersAndSecurity();
        toast('4 fresh Drive Vaults created & linked!');
      } else {
        var msg = (res && res.error) || 'Failed to create Drive Vaults';
        if (/unauthorized|expired|revoked/i.test(msg)) msg += ' — click Connect / Init Admin on Server.';
        toast(msg);
      }
    });

    $('btn-verify-chain').addEventListener('click', async function () {
      var appCfg = loadAppCfg();
      if (!appCfg.endpoints.admin) { toast('Save Admin DB Web App URL first.'); return; }
      var res = await sync.getJSON(appCfg.endpoints.admin, { action: 'verifyAuditChain' }, { target: 'admin' });
      if (res && res.ok) toast(res.intact ? ('Audit chain INTACT (' + res.rows + ' rows)') : ('ALERT: Broken at seq #' + res.brokenAtSeq));
      else toast((res && res.error) || 'Verify failed');
    });

    $('btn-run-digest').addEventListener('click', async function () {
      var appCfg = loadAppCfg();
      if (!appCfg.endpoints.admin) { toast('Save Admin DB Web App URL first.'); return; }
      var btn = $('btn-run-digest'); btn.disabled = true;
      try {
        var res = await sync.postJSON(appCfg.endpoints.admin, { action: 'runDigest' }, { target: 'admin' });
        toast(res && res.ok ? 'Daily digest emailed!' : ((res && res.error) || 'Digest failed'));
      } finally { btn.disabled = false; }
    });

    $('btn-run-backup').addEventListener('click', async function () {
      var appCfg = loadAppCfg();
      if (!appCfg.endpoints.admin) { toast('Save Admin DB Web App URL first.'); return; }
      var btn = $('btn-run-backup'); btn.disabled = true;
      try {
        var res = await sync.postJSON(appCfg.endpoints.admin, { action: 'runBackup' }, { target: 'admin' });
        toast(res && res.ok ? ('Backup saved: ' + res.fileName) : ((res && res.error) || 'Backup failed'));
      } finally { btn.disabled = false; }
    });

    $('btn-export-audit').addEventListener('click', function () {
      var adm = loadAdminDB();
      csv.downloadCSV(
        'BALSONS_v2027_Audit_' + schema.todayISO() + '.csv',
        ['Timestamp', 'Username', 'Role', 'Action', 'Detail'],
        (adm.audit || []).map(function (a) { return [a.t, a.username, a.role, a.action, a.detail]; })
      );
    });

    $('btn-export-backup').addEventListener('click', function () {
      var snap = storage.exportAllNamespaces();
      var blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'BALSONS_v2027_Full_Backup_' + schema.todayISO() + '.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      toast('Full backup JSON downloaded (session tokens excluded)');
    });

    // Vault Registry
    $('form-vault-doc').addEventListener('submit', function (e) {
      e.preventDefault();
      var rawUrl = $('vd-url').value.trim();
      var safeUrl = schema.sanitizeUrl(rawUrl);
      if (rawUrl && !safeUrl) { toast('Invalid URL. Use https:// or http://'); return; }
      var adm = loadAdminDB();
      adm.vaultDocs = Array.isArray(adm.vaultDocs) ? adm.vaultDocs : [];
      adm.vaultDocs.unshift(schema.createVaultDoc({
        mod: $('vd-mod').value,
        title: $('vd-title').value,
        category: $('vd-cat').value,
        ref: $('vd-ref').value,
        url: safeUrl,
        expiry: $('vd-exp').value,
        uploadedBy: session.username,
        note: $('vd-note').value
      }));
      var sr = storage.set(cfg.STORAGE_KEYS.admin, adm);
      if (!sr.ok) { toast(sr.error || 'Could not save vault record.'); return; }
      pushLocalAudit('VAULT_DOC_ADD', $('vd-title').value);
      e.target.reset();
      renderVaultPanel();
      toast('Vault document added');
    });
    $('vd-tbody').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-vd-del]');
      if (!btn) return;
      var id = btn.getAttribute('data-vd-del');
      if (typeof root.confirm === 'function' && !root.confirm('Delete vault document record ' + id + '? (Drive file itself is not deleted.)')) return;
      var adm = loadAdminDB();
      adm.vaultDocs = (adm.vaultDocs || []).filter(function (d) { return d.id !== id; });
      var sr = storage.set(cfg.STORAGE_KEYS.admin, adm);
      if (!sr.ok) { toast(sr.error || 'Delete failed.'); return; }
      pushLocalAudit('VAULT_DOC_DEL', id);
      renderVaultPanel();
      toast('Vault record removed');
    });
    $('vd-search').addEventListener('input', renderVaultPanel);
    $('vd-filter-mod').addEventListener('change', renderVaultPanel);

    bindGlobalSearch();
    startIdleWatcher();
    renderDashboard();
  });
})(window);
