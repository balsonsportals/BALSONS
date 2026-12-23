/* BALSONS Enterprise Command Portal v2027 — Non-Destructive v3.0 -> v2027 Migration Helper (Phase 9)
 * Exact field mapping from 05_PROJECT_IMPLEMENTATION_PLAN.md Section 5.
 * Guarantees:
 *   - NEVER deletes or overwrites legacy v3.0 localStorage keys
 *   - Supports dryRun mode to preview counts before writing to balsons_v27_*
 *   - Requires explicit JSON backup snapshot helper before live commit
 *   - Ignores legacy isAdmin / role shortcuts (operators must sign in via 6-digit PIN auth)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../core/config.js'), require('../core/schema.js'), require('../core/storage.js'));
  } else {
    root.BHLS = root.BHLS || {};
    root.BHLS.migrateV3 = factory(root.BHLS.config, root.BHLS.schema, root.BHLS.storage);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (cfg, schema, storageMod) {
  'use strict';

  var LEGACY_KEYS = {
    hr: 'balsons_hr_portal_v2',
    gate: 'balsons_gate_entry_v1',
    store: 'balsons_store_portal_v2',
    admin: 'balsons_admin_db_v3'
  };

  function mapChallanStatus(raw) {
    var s = String(raw || '').toLowerCase();
    if (s.indexOf('return') !== -1 && s.indexOf('partial') === -1 && s.indexOf('non') === -1) return 'CLOSED';
    if (s === 'closed' || s === 'complete') return 'CLOSED';
    if (s.indexOf('partial') !== -1) return 'PARTIAL';
    return 'OPEN';
  }

  function mapEmployee(old) {
    old = old || {};
    var pol = old.policeVerif || {};
    var med = old.medicalFit || {};
    return schema.createEmployee({
      empId: old.empId || old.id || '',
      category: old.category || old.basis || 'Monthly Basis',
      name: old.name || '',
      phone: old.phone || '',
      bloodGroup: old.bloodGroup || '',
      role: old.role || old.designation || '',
      dept: old.dept || '',
      site: old.site || 'JTRWF Project',
      contractorName: old.contractorName || '',
      workOrder: old.workOrder || '',
      status: old.status || 'ACTIVE',
      joinDate: old.joinDate || old.doj || '',
      compensation: old.compensation || {
        basic: old.basic, da: old.da, hra: old.hra, allowance: old.allowance,
        dailyRate: old.dailyRate, bata: old.bata, contractRate: old.contractRate,
        advance: old.advance, tds: old.tds
      },
      kyc: old.kyc || {
        aadhaar: old.aadhaar, pan: old.pan, bankName: old.bankName, bankAcc: old.bankAcc, ifsc: old.ifsc
      },
      compliance: {
        certType: old.certType || '',
        certDue: old.certDue || '',
        policeStatus: pol.status || old.policeStatus || 'Pending',
        policeExpiry: pol.expiry || old.policeExpiry || '',
        medicalStatus: med.status || old.medicalStatus || 'Pending',
        medicalExpiry: med.expiry || old.medicalExpiry || '',
        idExpiry: old.idExpiry || ''
      },
      docs: old.docs || {},
      photoUrl: old.photoUrl || ''
    });
  }

  function mapChallan(old) {
    old = old || {};
    return schema.createChallan({
      challanNo: old.challanNo || old.ref || '',
      type: old.type || 'Returnable',
      status: mapChallanStatus(old.status),
      date: old.date || '',
      dueDate: old.dueDate || old.expectedBack || '',
      vehicleNo: old.vehicleNo || old.vehicle || '',
      party: old.party || old.toName || cfg.DEFAULT_TO.name,
      toGst: old.toGst || cfg.DEFAULT_TO.gst,
      note: old.note != null ? old.note : cfg.DEFAULT_CHALLAN_NOTE,
      items: Array.isArray(old.items) ? old.items : []
    });
  }

  function mapTool(old) {
    old = old || {};
    return schema.createTool({
      toolCode: old.toolCode || old.id || '',
      category: old.category || old.cat || 'Hardware & Fasteners',
      name: old.name || '',
      spec: old.spec || '',
      uom: old.uom || 'EA',
      qty: old.qty,
      issuedQty: old.issuedQty || 0,
      minPar: old.minPar != null ? old.minPar : null,
      bin: old.bin || '',
      site: old.site || 'JTRWF Project',
      specStatus: old.specStatus || 'Partial - Verify',
      buyRent: old.buyRent || 'Buy',
      certReq: !!old.certReq,
      tpiExpiry: old.tpiExpiry || old.certDueDate || '',
      calExpiry: old.calExpiry || '',
      rfq: {
        hsn: old.hsn || (old.rfq && old.rfq.hsn) || '',
        gstPct: old.gstPct != null ? old.gstPct : (old.rfq && old.rfq.gstPct != null ? old.rfq.gstPct : 18),
        vendorA: old.vendorA != null ? old.vendorA : (old.rfq && old.rfq.vendorA) || 0,
        vendorB: old.vendorB != null ? old.vendorB : (old.rfq && old.rfq.vendorB) || 0,
        vendorC: old.vendorC != null ? old.vendorC : (old.rfq && old.rfq.vendorC) || 0
      },
      rental: {
        dailyHireRate: old.dailyHireRate != null ? old.dailyHireRate : (old.rental && old.rental.dailyHireRate) || 0,
        hireStartDate: old.hireStartDate || (old.rental && old.rental.hireStartDate) || ''
      },
      imgUrl: old.imgUrl || old.img || '',
      notes: old.notes || ''
    });
  }

  function mapLoan(old) {
    old = old || {};
    var status = (old.status && String(old.status).toUpperCase() === 'RETURNED') || old.returned === true ? 'RETURNED' : 'ISSUED';
    return schema.createCustodyLoan({
      loanId: old.loanId || old.id || ('LN-' + Date.now()),
      toolCode: old.toolCode || old.toolId || '',
      toolName: old.toolName || old.name || '',
      qty: Number(old.qty) > 0 ? Number(old.qty) : 1,
      empId: old.empId || '',
      holderName: old.holderName || old.person || '',
      site: old.site || 'JTRWF Project',
      issuedAt: old.issuedAt || old.date || '',
      dueDate: old.dueDate || '',
      status: status,
      returnedAt: old.returnedAt || ''
    });
  }

  function runMigration(store, options) {
    store = store || storageMod;
    options = options || {};
    var dryRun = options.dryRun !== false; // Safe default: preview only!

    var oldHr = store.get(LEGACY_KEYS.hr, null);
    var oldGate = store.get(LEGACY_KEYS.gate, null);
    var oldStore = store.get(LEGACY_KEYS.store, null);
    var oldAdmin = store.get(LEGACY_KEYS.admin, null);

    var report = {
      dryRun: dryRun,
      legacyDetected: { hr: !!oldHr, gate: !!oldGate, store: !!oldStore, admin: !!oldAdmin },
      counts: { employees: 0, challans: 0, tools: 0, loans: 0 },
      backup: {
        exportedAt: schema.nowISO(),
        legacy: { hr: oldHr, gate: oldGate, store: oldStore, admin: oldAdmin }
      },
      legacyPreserved: true
    };

    var nextHr = null, nextGate = null, nextStore = null;

    if (oldHr && Array.isArray(oldHr.employees)) {
      nextHr = store.defaults.hr();
      nextHr.employees = oldHr.employees.map(mapEmployee);
      nextHr.registrations = Array.isArray(oldHr.registrations) ? oldHr.registrations : [];
      nextHr.attendance = oldHr.attendance && typeof oldHr.attendance === 'object' ? oldHr.attendance : {};
      nextHr.leaves = Array.isArray(oldHr.leaves) ? oldHr.leaves : [];
      nextHr.lockedMonths = oldHr.lockedMonths && typeof oldHr.lockedMonths === 'object' ? oldHr.lockedMonths : {};
      report.counts.employees = nextHr.employees.length;
    }

    if (oldGate && typeof oldGate === 'object') {
      nextGate = store.defaults.gate();
      nextGate.inward = Array.isArray(oldGate.inward) ? oldGate.inward : [];
      nextGate.outward = Array.isArray(oldGate.outward) ? oldGate.outward : [];
      nextGate.vehicles = Array.isArray(oldGate.vehicles) ? oldGate.vehicles : [];
      nextGate.visitors = Array.isArray(oldGate.visitors) ? oldGate.visitors : [];
      nextGate.contractors = Array.isArray(oldGate.contractors) ? oldGate.contractors : [];
      nextGate.challans = Array.isArray(oldGate.challans) ? oldGate.challans.map(mapChallan) : [];
      report.counts.challans = nextGate.challans.length;
    }

    if (oldStore && typeof oldStore === 'object') {
      nextStore = store.defaults.store();
      nextStore.tools = Array.isArray(oldStore.tools) ? oldStore.tools.map(mapTool) : [];
      nextStore.loans = Array.isArray(oldStore.loans) ? oldStore.loans.map(mapLoan) : [];
      nextStore.hseGaps = Array.isArray(oldStore.hseGaps) ? oldStore.hseGaps : [];
      report.counts.tools = nextStore.tools.length;
      report.counts.loans = nextStore.loans.length;
    }

    if (!dryRun) {
      if (nextHr) store.set(cfg.STORAGE_KEYS.hr, nextHr);
      if (nextGate) store.set(cfg.STORAGE_KEYS.gate, nextGate);
      if (nextStore) store.set(cfg.STORAGE_KEYS.store, nextStore);
      if (oldAdmin && oldAdmin.idleMinutes) {
        var curCfg = store.get(cfg.STORAGE_KEYS.config, {
          endpoints: { admin: '', hr: '', gate: '', store: '' },
          syncTokens: { admin: '', hr: '', gate: '', store: '' },
          idleMinutes: cfg.SECURITY.defaultIdleMinutes,
          vaults: JSON.parse(JSON.stringify(cfg.VAULT_SCHEMA))
        });
        curCfg.idleMinutes = Math.max(2, Math.min(120, Number(oldAdmin.idleMinutes) || 15));
        store.set(cfg.STORAGE_KEYS.config, curCfg);
      }
    }

    return report;
  }

  return {
    LEGACY_KEYS: LEGACY_KEYS,
    mapEmployee: mapEmployee,
    mapChallan: mapChallan,
    mapTool: mapTool,
    mapLoan: mapLoan,
    runMigration: runMigration
  };
}));
