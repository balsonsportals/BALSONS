/* BALSONS Enterprise Command Portal v2027 — Collision-Free ID Generators (Phase 1)
 * Always computes max(numericSuffix) + 1 instead of array.length + 1.
 * Preserves Indian Financial Year Challan v4 format (FY starts April).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./config.js'));
  } else {
    root.BHLS = root.BHLS || {};
    root.BHLS.idgen = factory(root.BHLS.config);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (cfg) {
  'use strict';

  function padNum(n, width) {
    var s = String(n);
    while (s.length < width) s = '0' + s;
    return s;
  }

  function nextSeqId(records, field, prefix, width) {
    width = width || 3;
    var pfx = String(prefix || '');
    var maxN = 0;
    (records || []).forEach(function (r) {
      var val = r && r[field] ? String(r[field]).trim().toUpperCase() : '';
      if (val.indexOf(pfx.toUpperCase()) !== 0) return;
      var tail = val.slice(pfx.length);
      if (/^\d+$/.test(tail)) {
        var n = parseInt(tail, 10);
        if (n > maxN) maxN = n;
      }
    });
    return pfx + padNum(maxN + 1, width);
  }

  // Monthly -> M, Daily Wages -> D, Contract Employee -> C
  function nextEmpId(employees, category) {
    var c = String(category || '');
    var code = c.indexOf('Daily') !== -1 ? 'D' : (c.indexOf('Contract') !== -1 ? 'C' : 'M');
    return nextSeqId(employees, 'empId', 'BHLS-OR-' + code + '-', 3);
  }

  // Timezone-safe Indian Financial Year helper (April = month 4 starts FY)
  function getIndianFY(dateInput) {
    var y, m;
    if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dateInput.trim())) {
      var parts = dateInput.trim().slice(0, 10).split('-');
      y = parseInt(parts[0], 10);
      m = parseInt(parts[1], 10); // 1-12
    } else {
      var d = dateInput instanceof Date ? dateInput : (dateInput ? new Date(dateInput) : new Date());
      y = d.getFullYear();
      m = d.getMonth() + 1; // 1-12
    }
    var fyStart = m >= 4 ? y : y - 1;
    return String(fyStart).slice(-2) + '-' + String(fyStart + 1).slice(-2);
  }

  function nextChallanNo(challans, dateObj) {
    var fy = getIndianFY(dateObj);
    return nextSeqId(challans, 'challanNo', 'BHLS-CHL-' + fy + '-', 4);
  }

  function nextToolCode(tools, category) {
    var pfx = (cfg.STORE_CAT_PREFIXES && cfg.STORE_CAT_PREFIXES[category]) || 'TL';
    return nextSeqId(tools, 'toolCode', pfx + '-', 3);
  }

  return {
    nextSeqId: nextSeqId,
    nextEmpId: nextEmpId,
    getIndianFY: getIndianFY,
    nextChallanNo: nextChallanNo,
    nextToolCode: nextToolCode
  };
}));
