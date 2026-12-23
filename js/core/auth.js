/* BALSONS Enterprise Command Portal v2027 — Unified Auth, RBAC & Session Engine (Phase 1)
 * Enforces:
 *   1. Username + 6-Digit PIN (4-digit PINs strictly rejected)
 *   2. Strictly 1 user seat per department (admin, hr, gate, store)
 *   3. First-run Admin Setup Wizard (zero hardcoded default PINs)
 *   4. Salted SHA-256 per user + per-username brute-force lockout
 *   5. Public route allowlist (hr-register.html, hr-verify.html never redirected!)
 *   6. Single idleMinutes key propagated across all portals
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('./config.js'),
      require('./schema.js'),
      require('./storage.js')
    );
  } else {
    root.BHLS = root.BHLS || {};
    root.BHLS.auth = factory(root.BHLS.config, root.BHLS.schema, root.BHLS.storage);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (cfg, schema, storageMod) {
  'use strict';

  function getNodeCrypto() {
    if (typeof require === 'function') {
      try { return require('crypto'); } catch (e) { return null; }
    }
    return null;
  }

  function randomHex(byteLen) {
    byteLen = byteLen || 16;
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues) {
      var arr = new Uint8Array(byteLen);
      globalThis.crypto.getRandomValues(arr);
      return Array.from(arr).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
    }
    var nc = getNodeCrypto();
    if (nc && nc.randomBytes) return nc.randomBytes(byteLen).toString('hex');
    throw new Error('Secure cryptographic RNG unavailable in this environment.');
  }

  async function sha256Hex(text) {
    var str = String(text);
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle && typeof TextEncoder !== 'undefined') {
      var buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
      return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
    }
    var nc = getNodeCrypto();
    if (nc && nc.createHash) {
      return nc.createHash('sha256').update(str, 'utf8').digest('hex');
    }
    throw new Error('SHA-256 Web Crypto unavailable. Serve over HTTPS or localhost.');
  }

  async function hashPin6(pin, salt) {
    if (!schema.isValidPin6(pin)) {
      throw new Error('PIN must be strictly 6 digits (0-9). 4-digit PINs are not allowed.');
    }
    if (!salt || String(salt).length < 16) {
      throw new Error('Valid cryptographic salt is required.');
    }
    return sha256Hex('BALSONS_V27|' + salt + '|' + String(pin));
  }

  function timingSafeEqualStr(a, b) {
    var sa = String(a || ''), sb = String(b || '');
    if (sa.length !== sb.length) return false;
    var diff = 0;
    for (var i = 0; i < sa.length; i++) {
      diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
    }
    return diff === 0;
  }

  function isPublicPage(pathname) {
    var p = String(pathname || '').toLowerCase();
    var file = p.split('?')[0].split('#')[0].split('/').pop() || '';
    return cfg.PUBLIC_PAGES.indexOf(file) !== -1;
  }

  function isRoleAllowed(moduleRole, sessionRole) {
    if (!sessionRole || cfg.ROLES.indexOf(sessionRole) === -1) return false;
    if (moduleRole === 'admin') return sessionRole === 'admin';
    return sessionRole === moduleRole || sessionRole === 'admin';
  }

  function canAccessBridgeChannel(role, channel) {
    var allowed = cfg.BRIDGE_ACL[role] || [];
    return allowed.indexOf(channel) !== -1;
  }

  function getDefaultViewMode(role) {
    return cfg.DEFAULT_VIEW_MODE[role] || 'guard';
  }

  function isSessionExpired(session, nowMs) {
    if (!session || !session.username || !session.role) return true;
    var idleMin = Math.max(
      cfg.SECURITY.minIdleMinutes,
      Math.min(cfg.SECURITY.maxIdleMinutes, Number(session.idleMinutes || cfg.SECURITY.defaultIdleMinutes))
    );
    var last = Number(session.lastActive || session.loginAt || 0);
    if (!last) return true;
    return ((nowMs || Date.now()) - last) > (idleMin * 60 * 1000);
  }

  function createAuthService(store) {
    store = store || storageMod;

    var MAX_AUDIT_ROWS = 500;
    function pushAudit(adm, entry) {
      adm.audit = Array.isArray(adm.audit) ? adm.audit : [];
      adm.audit.unshift(entry);
      if (adm.audit.length > MAX_AUDIT_ROWS) adm.audit.length = MAX_AUDIT_ROWS;
    }

    function loadAdmin() {
      return store.get(cfg.STORAGE_KEYS.admin, store.defaults.admin());
    }
    function saveAdmin(adm) {
      return store.set(cfg.STORAGE_KEYS.admin, adm);
    }
    function getConfig() {
      return store.get(cfg.STORAGE_KEYS.config, {
        endpoints: { admin: '', hr: '', gate: '', store: '' },
        roleSyncToken: '',
        idleMinutes: cfg.SECURITY.defaultIdleMinutes,
        vaults: JSON.parse(JSON.stringify(cfg.VAULT_SCHEMA))
      });
    }

    function needsFirstRunSetup() {
      var adm = loadAdmin();
      var users = Array.isArray(adm.users) ? adm.users : [];
      return !users.some(function (u) { return u && u.role === 'admin' && u.active !== false; });
    }

    async function setupInitialAdmin(username, pin6, displayName) {
      if (!needsFirstRunSetup()) {
        return { ok: false, error: 'Admin account already initialized.' };
      }
      var uname = schema.normalizeUsername(username);
      if (!schema.isValidUsername(uname)) {
        return { ok: false, error: 'Username must be 3-32 chars (letters, digits, ., _, -).' };
      }
      if (!schema.isValidPin6(pin6)) {
        return { ok: false, error: 'PIN must be strictly 6 digits (0-9).' };
      }
      var salt = randomHex(16);
      var pinHash = await hashPin6(pin6, salt);
      var acct = schema.createUserAccount({
        username: uname,
        displayName: displayName || 'Admin',
        role: 'admin',
        pinHash: pinHash,
        pinSalt: salt,
        active: true,
        updatedBy: uname
      });
      var adm = loadAdmin();
      adm.users = [acct];
      pushAudit(adm, {
        t: schema.nowISO(),
        username: uname,
        role: 'admin',
        action: 'FIRST_RUN_SETUP',
        detail: 'Initialized Admin seat (' + uname + ')'
      });
      saveAdmin(adm);
      return { ok: true, user: schema.sanitizeUserPublic(acct) };
    }

    // Strictly 1 user seat per department role (admin, hr, gate, store)
    async function upsertDepartmentUser(actorSession, params) {
      if (!actorSession || actorSession.role !== 'admin') {
        return { ok: false, error: 'Only Admin can manage department usernames and 6-digit PINs.' };
      }
      params = params || {};
      var role = String(params.role || '').toLowerCase();
      if (cfg.ROLES.indexOf(role) === -1) return { ok: false, error: 'Invalid department role.' };
      var uname = schema.normalizeUsername(params.username);
      if (!schema.isValidUsername(uname)) {
        return { ok: false, error: 'Username must be 3-32 chars (letters, digits, ., _, -).' };
      }

      var adm = loadAdmin();
      adm.users = Array.isArray(adm.users) ? adm.users : [];
      // Prevent duplicate usernames across different roles
      var conflict = adm.users.find(function (u) {
        return u.username === uname && u.role !== role;
      });
      if (conflict) {
        return { ok: false, error: 'Username "' + uname + '" is already assigned to ' + conflict.role.toUpperCase() + '.' };
      }

      var existingIdx = adm.users.findIndex(function (u) { return u.role === role; });
      var existing = existingIdx >= 0 ? adm.users[existingIdx] : null;
      var pinSalt = existing ? existing.pinSalt : '';
      var pinHash = existing ? existing.pinHash : '';

      if (params.pin6 !== undefined && params.pin6 !== '') {
        if (!schema.isValidPin6(params.pin6)) {
          return { ok: false, error: 'PIN must be strictly 6 digits (0-9). 4-digit PINs are rejected.' };
        }
        pinSalt = randomHex(16);
        pinHash = await hashPin6(params.pin6, pinSalt);
      } else if (!existing) {
        return { ok: false, error: 'A 6-digit PIN is required when creating a new department account.' };
      }

      var active = params.active !== undefined ? !!params.active : (existing ? existing.active : true);
      if (role === 'admin' && !active) {
        return { ok: false, error: 'Cannot disable the Admin seat.' };
      }

      var acct = schema.createUserAccount({
        username: uname,
        displayName: params.displayName || (existing && existing.displayName) || cfg.ROLE_LABELS[role],
        role: role,
        pinHash: pinHash,
        pinSalt: pinSalt,
        active: active,
        mustChangePin: !!params.mustChangePin,
        updatedBy: actorSession.username
      });

      if (existingIdx >= 0) adm.users[existingIdx] = acct;
      else adm.users.push(acct);

      pushAudit(adm, {
        t: schema.nowISO(),
        username: actorSession.username,
        role: actorSession.role,
        action: existing ? 'USER_UPDATED' : 'USER_CREATED',
        detail: role.toUpperCase() + ' seat set to username "' + uname + '"' + (params.pin6 ? ' (6-digit PIN updated)' : '')
      });
      saveAdmin(adm);
      return { ok: true, user: schema.sanitizeUserPublic(acct) };
    }

    function listUsersPublic(actorSession) {
      if (!actorSession || actorSession.role !== 'admin') return [];
      var adm = loadAdmin();
      return (adm.users || []).map(schema.sanitizeUserPublic);
    }

    async function verifyLocalLogin(username, pin6, nowMs) {
      nowMs = nowMs || Date.now();
      var uname = schema.normalizeUsername(username);
      if (!schema.isValidUsername(uname)) {
        return { ok: false, error: 'Enter a valid username.' };
      }
      if (!schema.isValidPin6(pin6)) {
        return { ok: false, error: 'PIN must be strictly 6 digits.' };
      }

      var adm = loadAdmin();
      adm.lockouts = adm.lockouts || {};
      var lk = adm.lockouts[uname] || { fails: 0, until: 0 };
      if (lk.until > nowMs) {
        var rem = Math.ceil((lk.until - nowMs) / 1000);
        return { ok: false, locked: true, retrySec: rem, error: 'Account locked. Retry in ' + rem + 's.' };
      }

      var user = (adm.users || []).find(function (u) { return u.username === uname; });
      if (!user || !user.active) {
        return failAttempt(adm, uname, lk, nowMs, 'Invalid username or 6-digit PIN.');
      }

      var enteredHash = await hashPin6(pin6, user.pinSalt);
      if (!timingSafeEqualStr(enteredHash, user.pinHash)) {
        return failAttempt(adm, uname, lk, nowMs, 'Invalid username or 6-digit PIN.');
      }

      adm.lockouts[uname] = { fails: 0, until: 0 };
      var c = getConfig();
      var idleMinutes = Math.max(
        cfg.SECURITY.minIdleMinutes,
        Math.min(cfg.SECURITY.maxIdleMinutes, Number(c.idleMinutes || cfg.SECURITY.defaultIdleMinutes))
      );
      var session = {
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        viewMode: getDefaultViewMode(user.role),
        serverToken: '',
        authMode: 'local',
        loginAt: nowMs,
        lastActive: nowMs,
        idleMinutes: idleMinutes
      };
      store.set(cfg.STORAGE_KEYS.session, session);

      pushAudit(adm, {
        t: schema.nowISO(),
        username: user.username,
        role: user.role,
        action: 'LOGIN_OK',
        detail: 'Local verified login'
      });
      saveAdmin(adm);
      return { ok: true, session: session };
    }

    function failAttempt(adm, uname, lk, nowMs, msg) {
      lk.fails = (lk.fails || 0) + 1;
      var locked = false;
      if (lk.fails >= cfg.SECURITY.maxLoginAttempts) {
        lk.until = nowMs + cfg.SECURITY.lockoutMs;
        lk.fails = 0;
        locked = true;
      }
      adm.lockouts[uname] = lk;
      pushAudit(adm, {
        t: schema.nowISO(),
        username: uname,
        role: 'unknown',
        action: locked ? 'AUTH_LOCKOUT' : 'LOGIN_FAIL',
        detail: locked ? ('Locked ' + uname + ' for ' + (cfg.SECURITY.lockoutMs / 1000) + 's') : ('Failed attempt ' + lk.fails + '/' + cfg.SECURITY.maxLoginAttempts)
      });
      saveAdmin(adm);
      return {
        ok: false,
        locked: locked,
        attempts: lk.fails,
        error: locked
          ? ('Too many failed attempts — locked for ' + Math.round(cfg.SECURITY.lockoutMs / 1000) + 's.')
          : (msg + ' (' + lk.fails + '/' + cfg.SECURITY.maxLoginAttempts + ')')
      };
    }

    function getSession() {
      return store.get(cfg.STORAGE_KEYS.session, null);
    }

    function touchSession(nowMs) {
      var s = getSession();
      if (!s) return null;
      var t = nowMs || Date.now();
      // Never revive an already-expired session on late wake/mousemove
      if (isSessionExpired(s, t)) {
        store.remove(cfg.STORAGE_KEYS.session);
        return null;
      }
      s.lastActive = t;
      store.set(cfg.STORAGE_KEYS.session, s);
      return s;
    }

    function logout() {
      var s = getSession();
      if (s) {
        var adm = loadAdmin();
        pushAudit(adm, {
          t: schema.nowISO(),
          username: s.username,
          role: s.role,
          action: 'LOGOUT',
          detail: 'Session locked'
        });
        saveAdmin(adm);
      }
      store.remove(cfg.STORAGE_KEYS.session);
    }

    function guardPage(moduleRole, pathname, nowMs) {
      if (isPublicPage(pathname)) return { allowed: true, public: true, session: null };
      var s = getSession();
      if (!s || isSessionExpired(s, nowMs) || !isRoleAllowed(moduleRole, s.role)) {
        store.remove(cfg.STORAGE_KEYS.session);
        return { allowed: false, redirect: './index.html', reason: !s ? 'no_session' : (isSessionExpired(s, nowMs) ? 'expired' : 'role_denied') };
      }
      return { allowed: true, public: false, session: s };
    }

    async function logoutServer(syncClient) {
      var s = getSession();
      if (s && s.serverToken && syncClient) {
        var c = getConfig();
        var admEp = (c.endpoints && c.endpoints.admin) || '';
        if (admEp && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
          try { await syncClient.postJSON(admEp, { action: 'logout' }, { target: 'admin' }); } catch (e) {}
        }
      }
      logout();
    }

    return {
      needsFirstRunSetup: needsFirstRunSetup,
      setupInitialAdmin: setupInitialAdmin,
      upsertDepartmentUser: upsertDepartmentUser,
      listUsersPublic: listUsersPublic,
      verifyLocalLogin: verifyLocalLogin,
      getSession: getSession,
      touchSession: touchSession,
      logout: logout,
      logoutServer: logoutServer,
      guardPage: guardPage
    };
  }

  return {
    randomHex: randomHex,
    sha256Hex: sha256Hex,
    hashPin6: hashPin6,
    timingSafeEqualStr: timingSafeEqualStr,
    isPublicPage: isPublicPage,
    isRoleAllowed: isRoleAllowed,
    canAccessBridgeChannel: canAccessBridgeChannel,
    getDefaultViewMode: getDefaultViewMode,
    isSessionExpired: isSessionExpired,
    createAuthService: createAuthService
  };
}));
