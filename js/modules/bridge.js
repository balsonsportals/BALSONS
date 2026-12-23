/* BALSONS Enterprise Command Portal v2027 — Shared Control Dock & Cross-Portal Bridge (Phase 7)
 * Provides a single unified overlay across admin.html, hr.html, gate.html & store.html:
 *   - Floating Enterprise Control Dock (online/offline dot, offline queue flush, QR, Vault Upload,
 *     Digital Sign-Off Pad, Cross-Portal Bridge Inspector, Lock)
 *   - Mobile-safe positioning (sits neatly above .bottom-nav on <=680px screens)
 *   - Pure UMD bridge helpers (syncHrToGate, syncStoreToHr, closeStoreGatePass, getAccessibleChannels)
 *   - Strictly enforces cfg.BRIDGE_ACL and strips HR PII on every HR -> Gate push
 *   - ZERO hardcoded PINs, CORS-safe text/plain sync, ZERO external CDNs, ZERO Base64 logos
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('../core/config.js'),
      require('../core/schema.js'),
      require('../core/storage.js'),
      require('../core/sync.js'),
      require('../core/qr.js'),
      require('../core/vault.js')
    );
  } else {
    root.BHLS = root.BHLS || {};
    root.BHLS.bridge = factory(
      root.BHLS.config,
      root.BHLS.schema,
      root.BHLS.storage,
      root.BHLS.sync,
      root.BHLS.qr,
      root.BHLS.vault
    );
    if (typeof document !== 'undefined') {
      document.addEventListener('DOMContentLoaded', function () {
        root.BHLS.bridge.mountDock();
      });
    }
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (cfg, schema, storageMod, syncMod, qrMod, vaultMod) {
  'use strict';

  function createBridgeApi(store) {
    store = store || storageMod;

    function loadBridge() {
      return store.get(cfg.STORAGE_KEYS.bridge, store.defaults.bridge());
    }

    function saveBridge(br) {
      br.updatedAt = schema.nowISO();
      return store.set(cfg.STORAGE_KEYS.bridge, br);
    }

    function getAccessibleChannels(role) {
      var r = String(role || '').toLowerCase();
      return (cfg.BRIDGE_ACL && cfg.BRIDGE_ACL[r]) ? cfg.BRIDGE_ACL[r].slice() : [];
    }

    function syncHrToGate(employees) {
      var hrState = employees || (store.get(cfg.STORAGE_KEYS.hr, store.defaults.hr()).employees || []);
      var projected = hrState.map(schema.projectEmployeeForGate).filter(Boolean);
      var br = loadBridge();
      br.hr_to_gate = projected;
      saveBridge(br);
      return projected;
    }

    function syncStoreToHr(loans) {
      var list = loans || (store.get(cfg.STORAGE_KEYS.store, store.defaults.store()).loans || []);
      var holds = schema.computeExitClearanceHolds(list);
      var br = loadBridge();
      br.store_to_hr = holds;
      saveBridge(br);
      return holds;
    }

    function publishStoreGatePass(pass) {
      var br = loadBridge();
      br.store_to_gate = Array.isArray(br.store_to_gate) ? br.store_to_gate : [];
      var entry = {
        passId: String(pass.passId || ('GP-' + Date.now().toString().slice(-6))),
        toolCode: String(pass.toolCode || '').toUpperCase(),
        toolName: String(pass.toolName || ''),
        qty: Number(pass.qty) || 1,
        issuedTo: String(pass.issuedTo || ''),
        status: 'PENDING_GATE',
        createdAt: schema.nowISO()
      };
      br.store_to_gate.push(entry);
      saveBridge(br);
      return entry;
    }

    function closeStoreGatePass(passId, challanNo) {
      var br = loadBridge();
      var hit = null;
      (br.store_to_gate || []).forEach(function (p) {
        if (p.passId === passId) {
          p.status = 'CLOSED';
          p.challanNo = String(challanNo || '');
          hit = p;
        }
      });
      if (!hit) return null;
      br.gate_to_store = Array.isArray(br.gate_to_store) ? br.gate_to_store : [];
      var rec = {
        challanNo: String(challanNo || ''),
        passId: passId,
        toolCode: hit.toolCode,
        qty: hit.qty,
        acknowledged: false,
        closedAt: schema.nowISO()
      };
      br.gate_to_store.push(rec);
      saveBridge(br);
      return rec;
    }

    function acknowledgeGateReturn(passId) {
      var br = loadBridge();
      var found = false;
      (br.gate_to_store || []).forEach(function (r) {
        if (r.passId === passId) { r.acknowledged = true; r.ackAt = schema.nowISO(); found = true; }
      });
      if (found) saveBridge(br);
      return found;
    }

    return {
      loadBridge: loadBridge,
      getAccessibleChannels: getAccessibleChannels,
      syncHrToGate: syncHrToGate,
      syncStoreToHr: syncStoreToHr,
      publishStoreGatePass: publishStoreGatePass,
      closeStoreGatePass: closeStoreGatePass,
      acknowledgeGateReturn: acknowledgeGateReturn
    };
  }

  var api = createBridgeApi(storageMod);

  function detectPortalRole() {
    if (typeof document === 'undefined') return '';
    var p = String(window.location.pathname || '').toLowerCase();
    var file = p.split('/').pop() || '';
    if (cfg.PUBLIC_PAGES && cfg.PUBLIC_PAGES.indexOf(file) !== -1) return '';
    if (file === 'index.html' || file === '') return '';
    if (file === 'admin.html') return 'admin';
    if (file === 'hr.html') return 'hr';
    if (file === 'gate.html') return 'gate';
    if (file === 'store.html') return 'store';
    return '';
  }

  function dockToast(msg) {
    var old = document.getElementById('bhls-dock-toast');
    if (old) old.remove();
    var el = document.createElement('div');
    el.id = 'bhls-dock-toast';
    el.className = 'toast';
    el.textContent = String(msg);
    document.body.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.remove(); }, 2800);
  }

  function mountDock() {
    var portal = detectPortalRole();
    if (!portal) return;
    if (document.getElementById('bhls-dock-bar')) return;

    var session = storageMod.get(cfg.STORAGE_KEYS.session, null);
    if (!session || !session.username) return;
    var role = String(session.role || portal).toLowerCase();
    var sync = syncMod.createSyncClient({ store: storageMod });
    var vault = vaultMod.createVaultClient({ store: storageMod, sync: sync });

    // Mobile-safe dock placement above .bottom-nav + compact modal tweaks
    var style = document.createElement('style');
    style.id = 'bhls-dock-style';
    style.textContent =
      '@media (max-width: 680px) { #bhls-dock-bar { bottom: calc(var(--bnav-h, 58px) + 6px) !important; } }' +
      '.bhls-br-box { border:1px solid var(--border); border-radius:var(--r-md); padding:10px; background:var(--surface-alt); }';
    document.head.appendChild(style);

    // Floating dock bar
    var bar = document.createElement('div');
    bar.id = 'bhls-dock-bar';
    bar.className = 'ent-dock';
    bar.setAttribute('aria-label', 'Enterprise Control Dock');
    bar.innerHTML =
      '<span class="ent-dot" id="bhls-dock-dot" title="Network status"></span>' +
      '<button type="button" id="bhls-dock-queue" title="Tap to flush offline sync queue">Queue: 0</button>' +
      '<button type="button" id="bhls-dock-qr" title="Universal QR Lookup">QR</button>' +
      '<button type="button" id="bhls-dock-upload" title="Upload Photo / PDF to Drive Vault">Upload</button>' +
      '<button type="button" id="bhls-dock-sign" title="Digital Sign-Off Pad">Sign</button>' +
      '<button type="button" id="bhls-dock-bridge" title="Cross-Portal Bridge">Bridge</button>' +
      '<button type="button" id="bhls-dock-lock" class="dock-lock" title="Lock & Logout">Lock</button>';
    document.body.appendChild(bar);

    // Shared Modal container
    var modalBg = document.createElement('div');
    modalBg.id = 'bhls-dock-modal';
    modalBg.className = 'modal-backdrop hidden';
    modalBg.innerHTML =
      '<div class="modal" style="max-width:600px;">' +
        '<div class="modal-hd"><h3 id="bhls-dock-mtitle">Control Dock</h3><button type="button" class="modal-close" id="bhls-dock-mclose">&times;</button></div>' +
        '<div class="modal-bd" id="bhls-dock-mbody"></div>' +
      '</div>';
    document.body.appendChild(modalBg);

    function closeModal() { modalBg.classList.add('hidden'); }
    function openModal(title, html) {
      document.getElementById('bhls-dock-mtitle').textContent = title;
      document.getElementById('bhls-dock-mbody').innerHTML = html;
      modalBg.classList.remove('hidden');
    }
    document.getElementById('bhls-dock-mclose').addEventListener('click', closeModal);
    modalBg.addEventListener('click', function (e) { if (e.target === modalBg) closeModal(); });

    function refreshStatus() {
      var dot = document.getElementById('bhls-dock-dot');
      var online = navigator.onLine !== false;
      if (dot) {
        dot.classList.toggle('offline', !online);
        dot.title = online ? 'Online' : 'Offline — writes queued safely';
      }
      var qBtn = document.getElementById('bhls-dock-queue');
      if (qBtn) qBtn.textContent = 'Queue: ' + sync.getQueue().length;
    }

    async function doFlush() {
      var qLen = sync.getQueue().length;
      if (!qLen) { dockToast('Offline queue is empty.'); return; }
      if (navigator.onLine === false) { dockToast('Still offline — ' + qLen + ' item(s) waiting.'); return; }
      var res = await sync.flushQueue();
      refreshStatus();
      dockToast('Queue flush: ' + res.sent + ' sent, ' + res.remaining + ' left' + (res.deadLetter ? (' (' + res.deadLetter + ' failed)') : ''));
    }

    window.addEventListener('online', function () { refreshStatus(); doFlush(); });
    window.addEventListener('offline', refreshStatus);
    window.addEventListener('storage', function (e) {
      if (e && e.key === cfg.STORAGE_KEYS.queue) refreshStatus();
    });
    setInterval(refreshStatus, 4000);
    refreshStatus();

    document.getElementById('bhls-dock-queue').addEventListener('click', doFlush);
    document.getElementById('bhls-dock-lock').addEventListener('click', async function () {
      if (root.BHLS.auth && root.BHLS.auth.createAuthService) {
        await root.BHLS.auth.createAuthService(storageMod).logoutServer(sync);
      } else {
        storageMod.remove(cfg.STORAGE_KEYS.session);
      }
      window.location.replace('./index.html');
    });

    // 1. Universal QR Quick Lookup
    document.getElementById('bhls-dock-qr').addEventListener('click', function () {
      openModal('Universal QR Lookup',
        '<div style="display:flex;gap:6px;">' +
          '<input type="text" id="bhls-dock-qr-inp" placeholder="Paste Employee ID, Challan No, Tool SKU, or QR JSON…" />' +
          '<button type="button" class="btn btn-primary btn-sm" id="bhls-dock-qr-go">Check</button>' +
        '</div>' +
        '<div id="bhls-dock-qr-out" style="margin-top:8px;"></div>'
      );
      var go = function () {
        var raw = document.getElementById('bhls-dock-qr-inp').value;
        var p = qrMod ? qrMod.parseUniversalQR(raw) : { type: 'unknown', id: '' };
        var out = document.getElementById('bhls-dock-qr-out');
        var br = api.loadBridge();
        var html = '<div class="callout"><strong>Type:</strong> <span class="badge b-teal">' + schema.esc(p.type.toUpperCase()) + '</span> <strong class="mono">' + schema.esc(p.id || '—') + '</strong>';
        if (p.type === 'employee') {
          var emp = (br.hr_to_gate || []).find(function (x) { return String(x.empId).toUpperCase() === p.id; });
          var hold = (br.store_to_hr || []).find(function (h) { return String(h.empId).toUpperCase() === p.id; });
          html += '<div style="margin-top:6px;">Roster: ' + (emp ? ('<strong>' + schema.esc(emp.name) + '</strong> (' + schema.esc(emp.status) + ')') : 'Not published yet') + '</div>';
          if (hold) html += '<div style="margin-top:4px;"><span class="badge b-bad">HOLD_EXIT: ' + schema.esc(hold.openToolsCount) + ' tool(s)</span></div>';
          html += '<div style="margin-top:8px;"><a class="btn btn-sm btn-primary" href="./hr-verify.html?id=' + encodeURIComponent(p.id) + '" target="_blank" rel="noopener noreferrer">Open Verify Card</a></div>';
        } else if (p.type === 'tool') {
          var st = storageMod.get(cfg.STORAGE_KEYS.store, storageMod.defaults.store());
          var t = (st.tools || []).find(function (x) { return x.toolCode === p.id; });
          html += '<div style="margin-top:6px;">' + (t ? ('<strong>' + schema.esc(t.name) + '</strong> · Avail: ' + (schema.availQty(t) === null ? 'TBD' : schema.availQty(t)) + ' ' + schema.esc(t.uom)) : 'Tool SKU found by QR (open Store to inspect)') + '</div>';
        } else if (p.type === 'challan') {
          var gt = storageMod.get(cfg.STORAGE_KEYS.gate, storageMod.defaults.gate());
          var ch = (gt.challans || []).find(function (c) { return c.challanNo === p.id; });
          html += '<div style="margin-top:6px;">' + (ch ? ('Status: <strong>' + schema.esc(ch.status) + '</strong> · Party: ' + schema.esc(ch.party)) : 'Challan QR (open Main Gate to inspect)') + '</div>';
        }
        html += '</div>';
        out.innerHTML = html;
      };
      document.getElementById('bhls-dock-qr-go').addEventListener('click', go);
      document.getElementById('bhls-dock-qr-inp').focus();
    });

    // 2. Camera -> Drive Vault Upload
    document.getElementById('bhls-dock-upload').addEventListener('click', function () {
      var targetRole = role === 'admin' ? 'admin' : role;
      var roleOpts = (role === 'admin' ? cfg.ROLES : [targetRole]).map(function (r) {
        return '<option value="' + r + '"' + (r === targetRole ? ' selected' : '') + '>' + schema.esc(cfg.ROLE_LABELS[r]) + '</option>';
      }).join('');
      var catOpts = (cfg.VAULT_CATEGORIES || ['Other']).map(function (c) {
        return '<option value="' + schema.esc(c) + '">' + schema.esc(c) + '</option>';
      }).join('');
      openModal('Upload to Google Drive Vault',
        '<form id="bhls-dock-upform" style="display:flex;flex-direction:column;gap:8px;">' +
          '<div class="grid-2">' +
            '<div class="fg"><label>Target Vault</label><select id="bhls-up-role">' + roleOpts + '</select></div>' +
            '<div class="fg"><label>Subfolder</label><select id="bhls-up-sub"></select></div>' +
            '<div class="fg"><label>Document Category</label><select id="bhls-up-cat">' + catOpts + '</select></div>' +
            '<div class="fg"><label>Reference ID (Emp / Challan / SKU)</label><input id="bhls-up-ref" placeholder="e.g. BHLS-OR-M-001" required /></div>' +
            '<div class="fg"><label>Document Title</label><input id="bhls-up-title" placeholder="TPI Cert / Gate Photo / Bill" /></div>' +
            '<div class="fg"><label>Expiry Date (optional)</label><input id="bhls-up-exp" type="date" /></div>' +
          '</div>' +
          '<div class="fg"><label>Camera Photo or PDF (JPEG/PNG/WebP/PDF)</label><input id="bhls-up-file" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" capture="environment" required /></div>' +
          '<div class="btn-row" style="justify-content:flex-end;">' +
            '<button type="submit" class="btn btn-primary btn-sm" id="bhls-up-submit">Compress &amp; Upload</button>' +
          '</div>' +
        '</form>'
      );
      var fillSubs = function () {
        var r = document.getElementById('bhls-up-role').value;
        var subs = (cfg.VAULT_SCHEMA[r] && cfg.VAULT_SCHEMA[r].subfolders) || [];
        document.getElementById('bhls-up-sub').innerHTML = subs.map(function (s) {
          return '<option value="' + schema.esc(s) + '">' + schema.esc(s) + '</option>';
        }).join('');
      };
      fillSubs();
      document.getElementById('bhls-up-role').addEventListener('change', fillSubs);
      document.getElementById('bhls-dock-upform').addEventListener('submit', async function (e) {
        e.preventDefault();
        var file = document.getElementById('bhls-up-file').files[0];
        if (!file) return;
        var btn = document.getElementById('bhls-up-submit');
        btn.disabled = true;
        btn.textContent = 'Compressing…';
        try {
          var prepared = await vault.compressImageFile(file);
          btn.textContent = 'Uploading…';
          var res = await vault.uploadFile({
            role: document.getElementById('bhls-up-role').value,
            subfolderName: document.getElementById('bhls-up-sub').value,
            category: document.getElementById('bhls-up-cat').value,
            refId: document.getElementById('bhls-up-ref').value.trim(),
            title: document.getElementById('bhls-up-title').value.trim() || prepared.fileName,
            expiry: document.getElementById('bhls-up-exp').value,
            fileName: prepared.fileName,
            mimeType: prepared.mimeType,
            base64: prepared.dataUrl
          });
          refreshStatus();
          if (res && res.ok) {
            dockToast('Uploaded to Drive Vault: ' + (res.fileName || prepared.fileName));
            closeModal();
          } else if (res && res.queued) {
            dockToast('Offline — upload queued safely in Queue.');
            closeModal();
          } else {
            dockToast((res && res.error) || 'Upload failed.');
          }
        } catch (err) {
          dockToast((err && err.message) || 'File error.');
        } finally {
          btn.disabled = false;
          btn.textContent = 'Compress & Upload';
        }
      });
    });

    // 3. Digital Sign-Off Pad
    document.getElementById('bhls-dock-sign').addEventListener('click', function () {
      openModal('Digital Sign-Off Pad',
        '<div class="fg"><label>Reference / Remarks (e.g. Challan No / Tool Loan)</label><input id="bhls-sig-ref" placeholder="BHLS-CHL-26-27-0001" /></div>' +
        '<canvas id="bhls-dock-sigc" class="sig-canvas" width="540" height="170"></canvas>' +
        '<div class="btn-row">' +
          '<button type="button" class="btn btn-sm" id="bhls-sig-clr">Clear</button>' +
          '<button type="button" class="btn btn-primary btn-sm" id="bhls-sig-dl">Download PNG Sign-Off</button>' +
        '</div>'
      );
      var c = document.getElementById('bhls-dock-sigc');
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.strokeStyle = '#003B47';
      var down = false, dirty = false;
      var pos = function (e) {
        var r = c.getBoundingClientRect();
        var pt = e.touches ? e.touches[0] : e;
        return { x: (pt.clientX - r.left) * (c.width / r.width), y: (pt.clientY - r.top) * (c.height / r.height) };
      };
      var s = function (e) { e.preventDefault(); down = true; dirty = true; var p = pos(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); };
      var m = function (e) { if (!down) return; e.preventDefault(); var p = pos(e); ctx.lineTo(p.x, p.y); ctx.stroke(); };
      var u = function () { down = false; };
      c.addEventListener('mousedown', s); c.addEventListener('mousemove', m); window.addEventListener('mouseup', u);
      c.addEventListener('touchstart', s, { passive: false }); c.addEventListener('touchmove', m, { passive: false }); c.addEventListener('touchend', u);
      document.getElementById('bhls-sig-clr').addEventListener('click', function () {
        ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height); dirty = false;
      });
      document.getElementById('bhls-sig-dl').addEventListener('click', function () {
        if (!dirty) { dockToast('Please draw a signature first.'); return; }
        var ref = (document.getElementById('bhls-sig-ref').value || 'SIGNOFF').replace(/[^a-zA-Z0-9_-]/g, '_');
        var a = document.createElement('a');
        a.href = c.toDataURL('image/png');
        a.download = 'BALSONS_' + ref + '_' + schema.todayISO() + '.png';
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        dockToast('Signature saved.');
      });
    });

    // 4. Cross-Portal Bridge Modal (ACL-enforced)
    document.getElementById('bhls-dock-bridge').addEventListener('click', function () {
      var allowed = api.getAccessibleChannels(role);
      var br = api.loadBridge();
      var LABELS = {
        hr_to_gate: 'HR → Gate Roster (Sanitized, Zero PII)',
        store_to_gate: 'Store → Gate Returnable Tool Passes',
        gate_to_store: 'Gate → Store Returned Tool Passes',
        store_to_hr: 'Store → HR Exit-Clearance HOLD_EXIT'
      };
      var cards = allowed.map(function (ch) {
        var arr = Array.isArray(br[ch]) ? br[ch] : [];
        return '<div class="bhls-br-box"><div style="display:flex;justify-content:space-between;align-items:center;">' +
          '<strong>' + schema.esc(LABELS[ch] || ch) + '</strong>' +
          '<span class="badge b-teal mono">' + arr.length + ' item(s)</span></div></div>';
      }).join('');
      var acts = '';
      if (role === 'hr' || role === 'admin') {
        acts += '<button type="button" class="btn btn-sm btn-primary" id="bhls-br-push-hr">Push HR → Gate Roster</button>';
      }
      if (role === 'store' || role === 'admin') {
        acts += '<button type="button" class="btn btn-sm btn-dark" id="bhls-br-push-st">Refresh Store → HR Holds</button>';
      }
      acts += '<button type="button" class="btn btn-sm" id="bhls-br-pull">Pull Bridge from Admin Server</button>';

      openModal('Cross-Portal Data Bridge (' + role.toUpperCase() + ' ACL)',
        '<div style="display:flex;flex-direction:column;gap:8px;">' + cards + '</div>' +
        '<div class="btn-row" style="margin-top:8px;">' + acts + '</div>' +
        '<div style="font-size:11px;color:var(--text-muted);">Last updated: ' + schema.esc(br.updatedAt ? br.updatedAt.replace('T', ' ').slice(0, 19) : 'Local only') + '</div>'
      );

      var bHr = document.getElementById('bhls-br-push-hr');
      if (bHr) bHr.addEventListener('click', async function () {
        var list = api.syncHrToGate();
        var appCfg = storageMod.get(cfg.STORAGE_KEYS.config, {}) || {};
        if (appCfg.endpoints && appCfg.endpoints.admin && session.serverToken) {
          await sync.postJSON(appCfg.endpoints.admin, { action: 'pushBridge', channel: 'hr_to_gate', items: list, replace: true }, { target: 'admin', queueIfOffline: true });
        }
        dockToast('Published ' + list.length + ' sanitized worker pass(es) to Gate.');
        closeModal();
      });
      var bSt = document.getElementById('bhls-br-push-st');
      if (bSt) bSt.addEventListener('click', async function () {
        var list = api.syncStoreToHr();
        var appCfg = storageMod.get(cfg.STORAGE_KEYS.config, {}) || {};
        if (appCfg.endpoints && appCfg.endpoints.admin && session.serverToken) {
          await sync.postJSON(appCfg.endpoints.admin, { action: 'pushBridge', channel: 'store_to_hr', items: list, replace: true }, { target: 'admin', queueIfOffline: true });
        }
        dockToast('Published ' + list.length + ' HOLD_EXIT record(s) to HR.');
        closeModal();
      });
      document.getElementById('bhls-br-pull').addEventListener('click', async function () {
        var appCfg = storageMod.get(cfg.STORAGE_KEYS.config, {}) || {};
        var ep = (appCfg.endpoints && appCfg.endpoints.admin) || '';
        if (!ep) { dockToast('Admin DB URL not configured yet — showing local bridge.'); return; }
        var res = await sync.getJSON(ep, { action: 'pullBridge' }, { target: 'admin' });
        if (res && res.ok && res.bridge) {
          var next = api.loadBridge();
          Object.keys(res.bridge).forEach(function (ch) {
            if (allowed.indexOf(ch) !== -1 && Array.isArray(res.bridge[ch])) next[ch] = res.bridge[ch];
          });
          next.updatedAt = schema.nowISO();
          storageMod.set(cfg.STORAGE_KEYS.bridge, next);
          dockToast('Bridge synced from Admin server.');
          closeModal();
        } else {
          dockToast((res && res.error) || 'Bridge pull failed.');
        }
      });
    });
  }

  return Object.assign({ createBridgeApi: createBridgeApi, mountDock: mountDock }, api);
}));
