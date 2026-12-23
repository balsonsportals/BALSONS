/* BALSONS Enterprise Command Portal v2027 — Canonical Schema, Validators & Domain Calculators (Phase 1)
 * Single source of truth preventing all v3.0 cross-portal field drift bugs.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./config.js'));
  } else {
    root.BHLS = root.BHLS || {};
    root.BHLS.schema = factory(root.BHLS.config);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (cfg) {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // Only allow safe web/relative URLs (blocks javascript:, vbscript:, data:text/html)
  function sanitizeUrl(url) {
    var u = String(url == null ? '' : url).trim();
    if (!u) return '';
    if (/^(https?:\/\/|\.\/)/i.test(u)) return u;
    return '';
  }

  function normalizeEmployeeStatus(raw) {
    var st = String(raw || 'ACTIVE').trim().toUpperCase();
    if (/EXIT|TERM|RESIGN|RELIEV|INACT/.test(st)) return 'EXITED';
    if (/HOLD|SUSPEND/.test(st)) return 'ON_HOLD';
    return 'ACTIVE';
  }

  function nowISO() { return new Date().toISOString(); }
  function todayISO() { return new Date().toISOString().slice(0, 10); }

  function isValidDateISO(d) {
    if (!d) return false;
    var s = String(d).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var dt = new Date(s + 'T00:00:00Z');
    return !isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === s;
  }

  function daysUntil(targetISO, baseISO) {
    if (!isValidDateISO(targetISO)) return null;
    var base = isValidDateISO(baseISO) ? String(baseISO).slice(0, 10) : todayISO();
    var t1 = new Date(String(targetISO).slice(0, 10) + 'T00:00:00Z').getTime();
    var t0 = new Date(base + 'T00:00:00Z').getTime();
    return Math.round((t1 - t0) / 86400000);
  }

  function isValidPin6(pin) {
    return /^\d{6}$/.test(String(pin == null ? '' : pin));
  }

  function isValidUsername(u) {
    return /^[a-z0-9][a-z0-9._-]{2,31}$/.test(String(u == null ? '' : u).trim().toLowerCase());
  }

  function normalizeUsername(u) {
    return String(u == null ? '' : u).trim().toLowerCase();
  }

  // ---------- 1. User Account (Strictly 1 seat per dept, 6-Digit PIN) ----------
  function createUserAccount(input) {
    input = input || {};
    var username = normalizeUsername(input.username);
    var role = String(input.role || '').toLowerCase();
    if (!isValidUsername(username)) throw new Error('Invalid username (3-32 chars: a-z, 0-9, ., _, -)');
    if (cfg.ROLES.indexOf(role) === -1) throw new Error('Invalid role: ' + role);
    if (!input.pinHash || !input.pinSalt) throw new Error('pinHash and pinSalt are required');
    return {
      username: username,
      displayName: String(input.displayName || cfg.ROLE_LABELS[role]).trim(),
      role: role,
      pinHash: String(input.pinHash),
      pinSalt: String(input.pinSalt),
      active: input.active !== false,
      mustChangePin: !!input.mustChangePin,
      updatedAt: input.updatedAt || nowISO(),
      updatedBy: String(input.updatedBy || 'system')
    };
  }

  function sanitizeUserPublic(u) {
    if (!u) return null;
    return {
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      active: !!u.active,
      mustChangePin: !!u.mustChangePin,
      updatedAt: u.updatedAt || '',
      updatedBy: u.updatedBy || ''
    };
  }

  // ---------- 2. Employee (3-Basis: Monthly, Daily, Contract) ----------
  function createEmployee(input) {
    input = input || {};
    var cat = cfg.HR_CATEGORIES.indexOf(input.category) !== -1 ? input.category : 'Monthly Basis';
    var status = normalizeEmployeeStatus(input.status);
    var comp = input.compensation || {};
    var kyc = input.kyc || {};
    var cmp = input.compliance || {};
    var docs = input.docs || {};
    return {
      empId: String(input.empId || '').trim().toUpperCase(),
      category: cat,
      name: String(input.name || '').trim(),
      fatherName: String(input.fatherName || '').trim(),
      dob: isValidDateISO(input.dob) ? String(input.dob).slice(0, 10) : '',
      gender: String(input.gender || '').trim(),
      bloodGroup: String(input.bloodGroup || '').trim(),
      phone: String(input.phone || '').trim(),
      emergencyContact: String(input.emergencyContact || '').trim(),
      address: String(input.address || '').trim(),
      role: String(input.role || '').trim(),
      dept: String(input.dept || '').trim(),
      site: String(input.site || 'JTRWF Project').trim(),
      contractorName: String(input.contractorName || '').trim(),
      workOrder: String(input.workOrder || '').trim(),
      status: status,
      joinDate: isValidDateISO(input.joinDate) ? String(input.joinDate).slice(0, 10) : todayISO(),
      exitDate: isValidDateISO(input.exitDate) ? String(input.exitDate).slice(0, 10) : '',
      compensation: {
        basic: num0(comp.basic),
        da: num0(comp.da),
        hra: num0(comp.hra),
        conveyance: num0(comp.conveyance),
        allowance: num0(comp.allowance),
        dailyRate: num0(comp.dailyRate),
        bata: num0(comp.bata),
        contractRate: num0(comp.contractRate),
        advance: num0(comp.advance),
        tds: num0(comp.tds),
        dailyAdvances: (comp.dailyAdvances && typeof comp.dailyAdvances === 'object') ? Object.assign({}, comp.dailyAdvances) : {},
        openingBalances: (comp.openingBalances && typeof comp.openingBalances === 'object') ? Object.assign({}, comp.openingBalances) : {},
        paidAmounts: (comp.paidAmounts && typeof comp.paidAmounts === 'object') ? Object.assign({}, comp.paidAmounts) : {}
      },
      kyc: {
        aadhaar: String(kyc.aadhaar || '').trim(),
        pan: String(kyc.pan || '').trim().toUpperCase(),
        uan: String(kyc.uan || '').trim(),
        esic: String(kyc.esic || '').trim(),
        bankName: String(kyc.bankName || '').trim(),
        bankAcc: String(kyc.bankAcc || '').trim(),
        ifsc: String(kyc.ifsc || '').trim().toUpperCase()
      },
      compliance: {
        certType: String(cmp.certType || '').trim(),
        certDue: isValidDateISO(cmp.certDue) ? String(cmp.certDue).slice(0, 10) : '',
        policeStatus: String(cmp.policeStatus || 'Pending'),
        policeRef: String(cmp.policeRef || '').trim(),
        policeIssue: isValidDateISO(cmp.policeIssue) ? String(cmp.policeIssue).slice(0, 10) : '',
        policeExpiry: isValidDateISO(cmp.policeExpiry) ? String(cmp.policeExpiry).slice(0, 10) : '',
        policeRemarks: String(cmp.policeRemarks || '').trim(),
        medicalStatus: String(cmp.medicalStatus || 'Pending'),
        medicalClinic: String(cmp.medicalClinic || '').trim(),
        medicalIssue: isValidDateISO(cmp.medicalIssue) ? String(cmp.medicalIssue).slice(0, 10) : '',
        medicalExpiry: isValidDateISO(cmp.medicalExpiry) ? String(cmp.medicalExpiry).slice(0, 10) : '',
        medicalRemarks: String(cmp.medicalRemarks || '').trim(),
        idExpiry: isValidDateISO(cmp.idExpiry) ? String(cmp.idExpiry).slice(0, 10) : ''
      },
      docs: {
        aadhaar: docs.aadhaar || null,
        pan: docs.pan || null,
        bank: docs.bank || null,
        cert: docs.cert || null,
        police: docs.police || null,
        medical: docs.medical || null
      },
      driveFileUrls: (input.driveFileUrls && typeof input.driveFileUrls === 'object') ? Object.assign({}, input.driveFileUrls) : {},
      driveFolderUrl: sanitizeUrl(input.driveFolderUrl),
      photoUrl: String(input.photoUrl || ''),
      siteHistory: Array.isArray(input.siteHistory) ? input.siteHistory.slice() : [],
      updatedAt: input.updatedAt || nowISO()
    };
  }

  // Strictly sanitized HR -> Gate / Store bridge projection (ZERO salary/KYC/docs)
  function projectEmployeeForGate(emp) {
    if (!emp || !emp.empId) return null;
    return {
      empId: String(emp.empId).trim().toUpperCase(),
      name: String(emp.name || '').trim(),
      dept: String(emp.dept || '').trim(),
      status: normalizeEmployeeStatus(emp.status),
      idExpiry: (emp.compliance && emp.compliance.idExpiry) ? String(emp.compliance.idExpiry).slice(0, 10) : ''
    };
  }

  // Strictly minimal public QR verification card payload (ZERO salary/KYC/docs/phone)
  function projectEmployeeForVerify(emp) {
    if (!emp || !emp.empId) return null;
    var c = emp.compliance || {};
    return {
      empId: String(emp.empId).trim().toUpperCase(),
      name: String(emp.name || '').trim(),
      category: String(emp.category || ''),
      role: String(emp.role || ''),
      dept: String(emp.dept || ''),
      site: String(emp.site || 'JTRWF Project'),
      bloodGroup: String(emp.bloodGroup || ''),
      status: String(emp.status || 'ACTIVE').toUpperCase(),
      policeStatus: c.policeStatus || 'Pending',
      medicalStatus: c.medicalStatus || 'Pending',
      certDue: c.certDue || '',
      idExpiry: c.idExpiry || ''
    };
  }

  // ---------- 3. Store Tool & Custody Loan ----------
  function num0(v) {
    var n = Number(v);
    return (isNaN(n) || !isFinite(n) || n < 0) ? 0 : n;
  }

  function numOrNull(v) {
    if (v === '' || v === null || v === undefined) return null;
    var n = Number(v);
    return (isNaN(n) || !isFinite(n) || n < 0) ? null : n;
  }

  function createTool(input) {
    input = input || {};
    var rfq = input.rfq || {};
    var rent = input.rental || {};
    var vA = num0(rfq.vendorA), vB = num0(rfq.vendorB), vC = num0(rfq.vendorC);
    var l1 = computeL1Rate({ vendorA: vA, vendorB: vB, vendorC: vC });
    return {
      toolCode: String(input.toolCode || '').trim().toUpperCase(),
      category: String(input.category || 'Hardware & Fasteners').trim(),
      name: String(input.name || '').trim(),
      spec: String(input.spec || '').trim(),
      uom: String(input.uom || 'EA').trim().toUpperCase(),
      qty: numOrNull(input.qty),
      issuedQty: num0(input.issuedQty),
      minPar: numOrNull(input.minPar),
      bin: String(input.bin || '').trim(),
      site: String(input.site || 'JTRWF Project').trim(),
      specStatus: String(input.specStatus || 'Partial - Verify'),
      buyRent: input.buyRent === 'Evaluate Rent' ? 'Evaluate Rent' : 'Buy',
      certReq: !!input.certReq,
      certNo: String(input.certNo || '').trim(),
      tpiAgency: String(input.tpiAgency || '').trim(),
      tpiExpiry: isValidDateISO(input.tpiExpiry) ? String(input.tpiExpiry).slice(0, 10) : '',
      calExpiry: isValidDateISO(input.calExpiry) ? String(input.calExpiry).slice(0, 10) : '',
      certUrl: sanitizeUrl(input.certUrl),
      rfq: {
        hsn: String(rfq.hsn || '').trim(),
        gstPct: (rfq.gstPct === '' || rfq.gstPct == null) ? 18 : num0(rfq.gstPct),
        vendorA: vA,
        vendorB: vB,
        vendorC: vC,
        l1: l1
      },
      rental: {
        dailyHireRate: num0(rent.dailyHireRate),
        hireStartDate: isValidDateISO(rent.hireStartDate) ? String(rent.hireStartDate).slice(0, 10) : ''
      },
      imgUrl: sanitizeUrl(input.imgUrl),
      notes: String(input.notes || '').trim(),
      updatedAt: input.updatedAt || nowISO()
    };
  }

  function availQty(tool) {
    if (!tool || tool.qty === null || tool.qty === '' || tool.qty === undefined) return null;
    return Math.max(0, Number(tool.qty) - Number(tool.issuedQty || 0));
  }

  function computeL1Rate(rfq) {
    if (!rfq) return 0;
    var vals = [rfq.vendorA, rfq.vendorB, rfq.vendorC]
      .map(function (v) { return parseFloat(v); })
      .filter(function (v) { return !isNaN(v) && v > 0; });
    return vals.length ? Math.min.apply(null, vals) : 0;
  }

  function getTpiState(tool, baseISO) {
    if (!tool || !tool.certReq) return 'na';
    var dates = [];
    if (tool.tpiExpiry) dates.push(tool.tpiExpiry);
    if (tool.calExpiry) dates.push(tool.calExpiry);
    if (!dates.length) return 'unscheduled';
    var worst = 'unscheduled';
    var rank = { unscheduled: 0, valid: 1, soon: 2, expired: 3 };
    dates.forEach(function (exp) {
      var d = daysUntil(exp, baseISO);
      var st = (d === null) ? 'unscheduled' : (d < 0 ? 'expired' : (d <= cfg.SECURITY.expirySoonDays ? 'soon' : 'valid'));
      if (rank[st] > rank[worst]) worst = st;
    });
    return worst;
  }

  function calcRentalBurnRate(tool, baseISO) {
    var rent = (tool && tool.rental) || {};
    var rfq = (tool && tool.rfq) || {};
    var qty = (tool && tool.qty !== null && tool.qty !== undefined && tool.qty !== '') ? num0(tool.qty) : 1;
    var rate = num0(rent.dailyHireRate);
    if (!rate || qty === 0 || !isValidDateISO(rent.hireStartDate)) {
      return { days: 0, accrued: 0, buyPrice: 0, pct: 0, recommendation: qty === 0 ? 'ZERO_QTY' : 'UNSET' };
    }
    var days = Math.max(0, -daysUntil(rent.hireStartDate, baseISO) + 1);
    var accrued = Math.round(days * rate * qty);
    var l1 = computeL1Rate(rfq);
    var buyPrice = Math.round(l1 * qty);
    var pct = buyPrice > 0 ? Math.round((accrued / buyPrice) * 100) : 0;
    return {
      days: days,
      accrued: accrued,
      buyPrice: buyPrice,
      pct: pct,
      recommendation: (buyPrice > 0 && pct >= cfg.SECURITY.rentalBuyThresholdPct) ? 'BUY_NOW' : 'RENT_OK'
    };
  }

  function createCustodyLoan(input) {
    input = input || {};
    var st = String(input.status || 'ISSUED').toUpperCase() === 'RETURNED' ? 'RETURNED' : 'ISSUED';
    var qty = Number(input.qty);
    if (isNaN(qty) || !isFinite(qty) || qty <= 0) throw new Error('Loan quantity must be a finite number > 0');
    return {
      loanId: String(input.loanId || ('LN-' + Date.now())),
      toolCode: String(input.toolCode || '').trim().toUpperCase(),
      toolName: String(input.toolName || '').trim(),
      qty: qty,
      empId: String(input.empId || '').trim().toUpperCase(),
      holderName: String(input.holderName || '').trim(),
      site: String(input.site || 'JTRWF Project').trim(),
      zone: String(input.zone || '').trim(),
      issuedAt: isValidDateISO(input.issuedAt) ? String(input.issuedAt).slice(0, 10) : todayISO(),
      dueDate: isValidDateISO(input.dueDate) ? String(input.dueDate).slice(0, 10) : '',
      status: st,
      returnedAt: isValidDateISO(input.returnedAt) ? String(input.returnedAt).slice(0, 10) : '',
      sigUrl: String(input.sigUrl || ''),
      updatedAt: input.updatedAt || nowISO()
    };
  }

  // Canonical Store -> HR exit-clearance holds (fixes v3.0 broken status/empId bug)
  function computeExitClearanceHolds(loans) {
    var counts = {};
    (loans || []).forEach(function (l) {
      if (!l || String(l.status || '').toUpperCase() === 'RETURNED') return;
      var eid = String(l.empId || '').trim().toUpperCase();
      if (!eid) return;
      counts[eid] = (counts[eid] || 0) + 1;
    });
    return Object.keys(counts).sort().map(function (eid) {
      return { empId: eid, openToolsCount: counts[eid], status: 'HOLD_EXIT' };
    });
  }

  // ---------- 4. Gate Challan v4 ----------
  function computeChallanStatus(items, type) {
    if (type === 'Non-Returnable') return 'CLOSED';
    var list = Array.isArray(items) ? items.filter(function (i) { return i && (i.desc || Number(i.qty) > 0); }) : [];
    if (!list.length) return 'OPEN';
    var allDone = list.every(function (i) { return num0(i.recBack) >= num0(i.qty) && num0(i.qty) > 0; });
    if (allDone) return 'CLOSED';
    var anyDone = list.some(function (i) { return num0(i.recBack) > 0; });
    return anyDone ? 'PARTIAL' : 'OPEN';
  }

  function createChallan(input) {
    input = input || {};
    var rawType = String(input.type || 'Returnable').trim();
    var type = /non[\s\-]?return/i.test(rawType) ? 'Non-Returnable' : 'Returnable';
    var items = (Array.isArray(input.items) ? input.items : []).map(function (it) {
      return {
        desc: String((it && it.desc) || '').trim(),
        unit: String((it && it.unit) || 'NOS').trim().toUpperCase(),
        qty: num0(it && it.qty),
        recBack: num0(it && it.recBack)
      };
    });
    var st = input.status ? String(input.status).toUpperCase() : computeChallanStatus(items, type);
    if (['OPEN', 'PARTIAL', 'CLOSED'].indexOf(st) === -1) st = computeChallanStatus(items, type);
    return {
      challanNo: String(input.challanNo || '').trim().toUpperCase(),
      type: type,
      status: st,
      date: isValidDateISO(input.date) ? String(input.date).slice(0, 10) : todayISO(),
      dueDate: isValidDateISO(input.dueDate) ? String(input.dueDate).slice(0, 10) : '',
      vehicleNo: String(input.vehicleNo || '').trim().toUpperCase(),
      party: String(input.party || cfg.DEFAULT_TO.name).trim(),
      toAddr: String(input.toAddr || cfg.DEFAULT_TO.addr),
      toGst: String(input.toGst || cfg.DEFAULT_TO.gst),
      fromName: String(input.fromName || cfg.DEFAULT_FROM.name),
      fromAddr: String(input.fromAddr || cfg.DEFAULT_FROM.addr),
      fromGst: String(input.fromGst || cfg.DEFAULT_FROM.gst),
      note: String(input.note != null ? input.note : cfg.DEFAULT_CHALLAN_NOTE),
      linkedPassId: String(input.linkedPassId || '').trim(),
      items: items,
      updatedAt: input.updatedAt || nowISO()
    };
  }

  // ---------- 5. Vault Document Record ----------
  function createVaultDoc(input) {
    input = input || {};
    var mod = String(input.mod || 'Admin');
    var cat = cfg.VAULT_CATEGORIES.indexOf(input.category) !== -1 ? input.category : 'Other';
    return {
      id: String(input.id || ('VD-' + Date.now())),
      mod: mod,
      title: String(input.title || '').trim(),
      category: cat,
      ref: String(input.ref || '').trim(),
      url: sanitizeUrl(input.url),
      expiry: isValidDateISO(input.expiry) ? String(input.expiry).slice(0, 10) : '',
      uploadedBy: String(input.uploadedBy || ''),
      note: String(input.note || '').trim(),
      createdAt: input.createdAt || todayISO()
    };
  }

  // ---------- 6. Unified Cross-Portal Expiry Radar (Canonical Keys) ----------
  function computeExpiryRadar(baseISO, sources) {
    sources = sources || {};
    var items = [];

    (sources.employees || []).forEach(function (e) {
      if (!e || e.status === 'EXITED') return;
      var c = e.compliance || {};
      var labelBase = e.name || e.empId || 'Employee';
      if (c.medicalExpiry) items.push({ module: 'HR', ref: e.empId, label: labelBase + ' Medical', dueDate: c.medicalExpiry });
      if (c.policeExpiry) items.push({ module: 'HR', ref: e.empId, label: labelBase + ' Police Verif', dueDate: c.policeExpiry });
      if (c.certDue) items.push({ module: 'HR', ref: e.empId, label: labelBase + ' Safety Cert', dueDate: c.certDue });
      if (c.idExpiry) items.push({ module: 'HR', ref: e.empId, label: labelBase + ' ID / Gate Pass', dueDate: c.idExpiry });
    });

    (sources.challans || []).forEach(function (ch) {
      if (!ch || ch.type === 'Non-Returnable' || ch.status === 'CLOSED') return;
      if (ch.dueDate) items.push({ module: 'Gate', ref: ch.challanNo, label: 'Returnable Challan Due', dueDate: ch.dueDate });
    });

    (sources.inward || []).forEach(function (m) {
      if (m && m.tpiDue) items.push({ module: 'Gate', ref: m.ref, label: (m.desc || 'Inward Equipment') + ' TPI', dueDate: m.tpiDue });
    });

    (sources.tools || []).forEach(function (t) {
      if (!t) return;
      var lbl = t.name || t.toolCode || 'Tool';
      if (t.tpiExpiry) items.push({ module: 'Store', ref: t.toolCode, label: lbl + ' TPI Cert', dueDate: t.tpiExpiry });
      if (t.calExpiry) items.push({ module: 'Store', ref: t.toolCode, label: lbl + ' Calibration', dueDate: t.calExpiry });
    });

    var out = { expired: [], d7: [], d15: [], d30: [] };
    items.forEach(function (it) {
      var days = daysUntil(it.dueDate, baseISO);
      if (days === null) return;
      var rec = Object.assign({}, it, { daysLeft: days });
      if (days < 0) out.expired.push(rec);
      else if (days <= 7) out.d7.push(rec);
      else if (days <= 15) out.d15.push(rec);
      else if (days <= 30) out.d30.push(rec);
    });
    // Sort most urgent (lowest daysLeft) first in every bucket
    ['expired', 'd7', 'd15', 'd30'].forEach(function (k) {
      out[k].sort(function (a, b) { return a.daysLeft - b.daysLeft; });
    });
    return out;
  }

  // ---------- 7. HR 3-Engine Payroll & Billing Calculators ----------
  function calcMonthlyPayroll(emp, epfCap15k) {
    var comp = (emp && emp.compensation) || {};
    var basic = num0(comp.basic), da = num0(comp.da), hra = num0(comp.hra);
    var conv = num0(comp.conveyance), allow = num0(comp.allowance);
    var adv = num0(comp.advance), tds = num0(comp.tds);
    var gross = basic + da + hra + conv + allow;
    var pfBase = Math.min(basic + da, epfCap15k === false ? 25000 : 15000);
    var epf = Math.round(pfBase * 0.12);
    var epsEr = Math.round(pfBase * 0.0833);
    var epfEr = Math.max(0, epf - epsEr);
    var edliEr = Math.round(pfBase * 0.005);
    var esi = (gross > 0 && gross <= 21000) ? Math.ceil(gross * 0.0075) : 0;
    var esiEr = (gross > 0 && gross <= 21000) ? Math.ceil(gross * 0.0325) : 0;
    var pt = gross >= 21000 ? 200 : 0; // Professional Tax ₹200 when gross >= ₹21,000
    var totalDed = epf + esi + pt + adv + tds;
    return {
      basic: basic, da: da, hra: hra, conv: conv, allow: allow,
      gross: gross, pfBase: pfBase,
      epf: epf, epsEr: epsEr, epfEr: epfEr, edliEr: edliEr,
      esi: esi, esiEr: esiEr, pt: pt,
      adv: adv, tds: tds, totalDed: totalDed,
      net: Math.max(0, gross - totalDed)
    };
  }

  function sumDailyAdvances(dailyAdvMap) {
    if (!dailyAdvMap || typeof dailyAdvMap !== 'object') return 0;
    return Object.keys(dailyAdvMap).reduce(function (s, k) {
      return s + num0(dailyAdvMap[k]);
    }, 0);
  }

  function calcDailyPayroll(emp, days, monthKey) {
    var comp = (emp && emp.compensation) || {};
    var rate = num0(comp.dailyRate), bata = num0(comp.bata);
    var d = num0(days);
    var baseWages = Math.round(d * rate);
    var bataTotal = Math.round(d * bata);
    var gross = baseWages + bataTotal;
    var dailyAdvTotal = sumDailyAdvances(comp.dailyAdvances);
    var instAdv = num0(comp.advance);
    var adv = dailyAdvTotal + instAdv;
    var opening = monthKey ? num0(comp.openingBalances && comp.openingBalances[monthKey]) : 0;
    var paidAmt = monthKey ? num0(comp.paidAmounts && comp.paidAmounts[monthKey]) : 0;
    var net = Math.max(0, gross - adv);
    var closing = opening + gross - adv - paidAmt;
    return {
      days: d, rate: rate, bata: bata,
      baseWages: baseWages, bataTotal: bataTotal, gross: gross,
      dailyAdvTotal: dailyAdvTotal, instAdv: instAdv, adv: adv,
      opening: opening, paidAmt: paidAmt, net: net, closing: closing
    };
  }

  function calcContractBilling(emp, days, monthKey) {
    var comp = (emp && emp.compensation) || {};
    var rate = num0(comp.contractRate || comp.dailyRate);
    var d = num0(days);
    var gross = Math.round(d * rate);
    var adv = num0(comp.advance);
    var tds = num0(comp.tds);
    var paidAmt = monthKey ? num0(comp.paidAmounts && comp.paidAmounts[monthKey]) : 0;
    var totalDed = adv + tds;
    var net = Math.max(0, gross - totalDed);
    return {
      days: d, rate: rate, gross: gross,
      adv: adv, tds: tds, totalDed: totalDed,
      paidAmt: paidAmt, net: net, balance: Math.max(0, net - paidAmt)
    };
  }

  return {
    esc: esc,
    sanitizeUrl: sanitizeUrl,
    normalizeEmployeeStatus: normalizeEmployeeStatus,
    nowISO: nowISO,
    todayISO: todayISO,
    isValidDateISO: isValidDateISO,
    daysUntil: daysUntil,
    isValidPin6: isValidPin6,
    isValidUsername: isValidUsername,
    normalizeUsername: normalizeUsername,
    createUserAccount: createUserAccount,
    sanitizeUserPublic: sanitizeUserPublic,
    createEmployee: createEmployee,
    projectEmployeeForGate: projectEmployeeForGate,
    projectEmployeeForVerify: projectEmployeeForVerify,
    createTool: createTool,
    availQty: availQty,
    computeL1Rate: computeL1Rate,
    getTpiState: getTpiState,
    calcRentalBurnRate: calcRentalBurnRate,
    createCustodyLoan: createCustodyLoan,
    computeExitClearanceHolds: computeExitClearanceHolds,
    computeChallanStatus: computeChallanStatus,
    createChallan: createChallan,
    createVaultDoc: createVaultDoc,
    computeExpiryRadar: computeExpiryRadar,
    calcMonthlyPayroll: calcMonthlyPayroll,
    sumDailyAdvances: sumDailyAdvances,
    calcDailyPayroll: calcDailyPayroll,
    calcContractBilling: calcContractBilling
  };
}));
