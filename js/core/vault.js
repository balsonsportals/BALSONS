/* BALSONS Enterprise Command Portal v2027 — Shared Drive Vault Upload Client (Phase 7)
 * Guarantees:
 *   - Strict MIME allowlist (JPEG, PNG, WebP, PDF) matching all 4 Apps Script backends
 *   - Client-side JPEG compression via canvas (keeps mobile photos fast & quota-safe)
 *   - Exact backend payload mapping:
 *       admin/hr -> admin-db uploadVaultFile (8 MB max)
 *       gate     -> gate-db  uploadGatePhoto (6 MB max)
 *       store    -> store-db uploadStoreDoc  (6 MB max)
 *   - Offline queueing via BHLS.sync (zero data loss, CORS-safe text/plain)
 *   - Records uploaded Drive metadata into balsons_v27_admin.vaultDocs
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./config.js'), require('./schema.js'), require('./storage.js'), require('./sync.js'));
  } else {
    root.BHLS = root.BHLS || {};
    root.BHLS.vault = factory(root.BHLS.config, root.BHLS.schema, root.BHLS.storage, root.BHLS.sync);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (cfg, schema, storageMod, syncMod) {
  'use strict';

  var ALLOWED_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
  var MAX_BYTES = { admin: 8 * 1024 * 1024, hr: 8 * 1024 * 1024, gate: 6 * 1024 * 1024, store: 6 * 1024 * 1024 };

  function validateMime(mime) {
    return ALLOWED_MIMES.indexOf(String(mime || '').toLowerCase().trim()) !== -1;
  }

  function estimateBytesFromDataUrl(dataUrl) {
    var s = String(dataUrl || '');
    var idx = s.indexOf('base64,');
    if (idx === -1) return 0;
    var b64 = s.slice(idx + 7).replace(/\s/g, '');
    return Math.floor((b64.length * 3) / 4);
  }

  function compressImageFile(file, opts) {
    opts = opts || {};
    var maxW = opts.maxWidth || 1280;
    var quality = opts.quality || 0.78;
    return new Promise(function (resolve, reject) {
      if (!file) { reject(new Error('No file selected.')); return; }
      var mime = String(file.type || '').toLowerCase();
      if (!validateMime(mime)) {
        reject(new Error('Unsupported file type. Allowed: JPEG, PNG, WebP, PDF.'));
        return;
      }
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('Could not read file.')); };
      reader.onload = function () {
        var result = String(reader.result || '');
        if (mime === 'application/pdf' || typeof Image === 'undefined' || typeof document === 'undefined') {
          resolve({ dataUrl: result, mimeType: mime, fileName: file.name || 'upload.pdf' });
          return;
        }
        var img = new Image();
        img.onerror = function () { reject(new Error('Could not decode image file.')); };
        img.onload = function () {
          var scale = Math.min(1, maxW / (img.width || maxW));
          var canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          var ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          var outName = String(file.name || 'photo.jpg').replace(/\.[^.]+$/, '') + '.jpg';
          resolve({
            dataUrl: canvas.toDataURL('image/jpeg', quality),
            mimeType: 'image/jpeg',
            fileName: outName
          });
        };
        img.src = result;
      };
      reader.readAsDataURL(file);
    });
  }

  function createVaultClient(opts) {
    opts = opts || {};
    var store = opts.store || storageMod;
    var sync = opts.sync || syncMod.createSyncClient({ store: store });

    function resolveUploadTarget(role, appCfg) {
      var r = String(role || 'admin').toLowerCase();
      if (cfg.ROLES.indexOf(r) === -1) r = 'admin';
      var eps = (appCfg && appCfg.endpoints) || {};
      if (r === 'gate' && eps.gate) return { role: r, target: 'gate', endpoint: eps.gate, action: 'uploadGatePhoto' };
      if (r === 'store' && eps.store) return { role: r, target: 'store', endpoint: eps.store, action: 'uploadStoreDoc' };
      if (eps.admin) return { role: r, target: 'admin', endpoint: eps.admin, action: 'uploadVaultFile' };
      return { role: r, target: r, endpoint: '', action: r === 'gate' ? 'uploadGatePhoto' : (r === 'store' ? 'uploadStoreDoc' : 'uploadVaultFile') };
    }

    function registerDocLocal(entry) {
      var adm = store.get(cfg.STORAGE_KEYS.admin, store.defaults.admin());
      adm.vaultDocs = Array.isArray(adm.vaultDocs) ? adm.vaultDocs : [];
      var doc = schema.createVaultDoc(entry);
      adm.vaultDocs.unshift(doc);
      store.set(cfg.STORAGE_KEYS.admin, adm);
      return doc;
    }

    async function uploadFile(input) {
      input = input || {};
      var role = String(input.role || 'admin').toLowerCase();
      if (cfg.ROLES.indexOf(role) === -1) role = 'admin';
      var dataUrl = String(input.base64 || '');
      var m = dataUrl.match(/^data:([^;]+);base64,/i);
      var mime = (m ? m[1] : String(input.mimeType || '')).toLowerCase().trim();
      if (!validateMime(mime)) {
        return { ok: false, error: 'Unsupported file type. Allowed: JPEG, PNG, WebP, PDF.' };
      }
      var maxB = MAX_BYTES[role] || 6 * 1024 * 1024;
      var estB = estimateBytesFromDataUrl(dataUrl);
      if (estB > maxB) {
        return { ok: false, error: 'File exceeds ' + Math.round(maxB / (1024 * 1024)) + ' MB limit.' };
      }

      var bp = cfg.VAULT_SCHEMA[role] || cfg.VAULT_SCHEMA.admin;
      var subName = String(input.subfolderName || bp.subfolders[0] || '');
      if (bp.subfolders.indexOf(subName) === -1) subName = bp.subfolders[0];
      var fileName = String(input.fileName || 'upload.jpg').slice(0, 80);
      var ref = String(input.refId || input.ref || input.toolCode || 'DOC').trim().slice(0, 60);
      var appCfg = store.get(cfg.STORAGE_KEYS.config, {}) || {};
      var dest = resolveUploadTarget(role, appCfg);

      if (!dest.endpoint) {
        return { ok: false, unconfigured: true, error: 'Configure the ' + dest.target.toUpperCase() + ' / Admin Web App URL in Admin Settings first.' };
      }

      var payload;
      if (dest.action === 'uploadGatePhoto') {
        payload = { action: 'uploadGatePhoto', subfolderName: subName, ref: ref, fileName: fileName, base64: dataUrl };
      } else if (dest.action === 'uploadStoreDoc') {
        payload = { action: 'uploadStoreDoc', subfolderName: subName, toolCode: ref, fileName: fileName, base64: dataUrl };
      } else {
        payload = { action: 'uploadVaultFile', role: role, subfolderName: subName, refId: ref, fileName: fileName, base64: dataUrl, mimeType: mime };
      }

      var res = await sync.postJSON(dest.endpoint, payload, { target: dest.target, queueIfOffline: true });
      if (res && res.ok) {
        var session = store.get(cfg.STORAGE_KEYS.session, {}) || {};
        var doc = registerDocLocal({
          mod: role === 'hr' ? 'HR' : (role === 'gate' ? 'Gate' : (role === 'store' ? 'Store' : 'Admin')),
          title: String(input.title || fileName),
          category: input.category || 'Other',
          ref: ref,
          url: res.viewUrl || '',
          expiry: input.expiry || '',
          uploadedBy: session.username || role,
          note: String(input.note || ('Uploaded to ' + subName))
        });
        return Object.assign({}, res, { vaultDoc: doc });
      }
      return res;
    }

    return {
      ALLOWED_MIMES: ALLOWED_MIMES,
      MAX_BYTES: MAX_BYTES,
      validateMime: validateMime,
      compressImageFile: compressImageFile,
      uploadFile: uploadFile
    };
  }

  return {
    ALLOWED_MIMES: ALLOWED_MIMES,
    MAX_BYTES: MAX_BYTES,
    validateMime: validateMime,
    compressImageFile: compressImageFile,
    createVaultClient: createVaultClient
  };
}));
