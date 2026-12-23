/* BALSONS Enterprise Command Portal v2027 — Universal QR Parser & Smart Gate Router (Phase 1)
 * Fixes v3.0 gate.html bug where scanning an Employee QR filled Challan Ref & Material Desc.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BHLS = root.BHLS || {};
    root.BHLS.qr = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function parseUniversalQR(rawText) {
    var txt = String(rawText || '').trim();
    if (!txt) return { type: 'unknown', id: '', raw: txt, meta: null };

    // 1. JSON payload
    if (txt.charAt(0) === '{') {
      try {
        var obj = JSON.parse(txt);
        var emp = obj.empId || obj.employeeId || obj.EMP_ID;
        if (emp) return { type: 'employee', id: String(emp).trim().toUpperCase(), raw: txt, meta: obj };
        var chl = obj.challanNo || obj.CHALLAN || obj.ref;
        if (chl) return { type: 'challan', id: String(chl).trim().toUpperCase(), raw: txt, meta: obj };
        var tool = obj.toolCode || obj.TOOL_CODE || obj.toolId || obj.sku || obj.id;
        if (tool && /^(?:HF|LR|PT|MT|CC|CS|SP|TL|TOOL|STR|ST)-/i.test(String(tool))) {
          return { type: 'tool', id: String(tool).trim().toUpperCase(), raw: txt, meta: obj };
        }
        if (obj.toolCode || obj.TOOL_CODE || obj.toolId || obj.sku) {
          return { type: 'tool', id: String(obj.toolCode || obj.TOOL_CODE || obj.toolId || obj.sku).trim().toUpperCase(), raw: txt, meta: obj };
        }
      } catch (e) {}
    }

    // 2. Challan v4 number (BHLS-CHL-26-27-0001)
    var chlM = txt.match(/(BHLS-CHL-[A-Z0-9\-]+)/i);
    if (chlM) return { type: 'challan', id: chlM[1].toUpperCase(), raw: txt, meta: null };

    // 3. Employee ID (BHLS-OR-M-001 / BHLS-OR-D-001 / BHLS-OR-C-001 / ID: ... / EMP-...)
    var bhlsEmp = txt.match(/(BHLS-OR-[MDC]-\d+)/i);
    if (bhlsEmp) return { type: 'employee', id: bhlsEmp[1].toUpperCase(), raw: txt, meta: extractKvLines(txt) };
    var empLabel = txt.match(/(?:EMP[\s:\-#]+|ID[\s:\-#]+)(BHLS-[A-Z0-9\-]+|[A-Z]{2,5}-?\d{3,6})/i) ||
                   txt.match(/^(BHLS-(?:M|D|C|EMP)-?\d+)/i);
    if (empLabel) return { type: 'employee', id: empLabel[1].toUpperCase(), raw: txt, meta: extractKvLines(txt) };

    // 4. Store Tool SKU (HF-001, LR-012, PT-004, MT-003, CC-002, CS-005, SP-001, TL-..., TOOL-...)
    var toolM = txt.match(/\b((?:HF|LR|PT|MT|CC|CS|SP|TL|TOOL|STR|ST)-\d{2,6})\b/i);
    if (toolM) return { type: 'tool', id: toolM[1].toUpperCase(), raw: txt, meta: extractKvLines(txt) };

    return { type: 'generic', id: txt.slice(0, 64), raw: txt, meta: null };
  }

  function extractKvLines(txt) {
    var out = {};
    String(txt || '').split(/[\r\n|]+/).forEach(function (part) {
      var idx = part.indexOf(':');
      if (idx > 0) {
        var k = part.slice(0, idx).trim().toLowerCase();
        var v = part.slice(idx + 1).trim();
        if (k && v) out[k] = v;
      }
    });
    return Object.keys(out).length ? out : null;
  }

  // Strictly maps QR types to the RIGHT Main Gate workflow (never mixes worker into material!)
  function routeQrForGate(parsed) {
    if (!parsed || parsed.type === 'unknown') {
      return { action: 'none', tab: 'dashboard', label: 'Unrecognized QR', fill: {} };
    }
    if (parsed.type === 'employee') {
      return {
        action: 'verify_worker_pass',
        tab: 'dashboard',
        label: 'Verify Employee Gate Pass',
        fill: { empId: parsed.id }
      };
    }
    if (parsed.type === 'challan') {
      return {
        action: 'open_challan',
        tab: 'challans',
        label: 'Open Challan v4 / Log Return',
        fill: { challanNo: parsed.id }
      };
    }
    if (parsed.type === 'tool') {
      return {
        action: 'check_tool_gate_pass',
        tab: 'inward',
        label: 'Check Store Returnable Gate Pass',
        fill: { toolCode: parsed.id }
      };
    }
    return { action: 'manual_lookup', tab: 'dashboard', label: 'Manual Lookup', fill: { query: parsed.id } };
  }

  return {
    parseUniversalQR: parseUniversalQR,
    routeQrForGate: routeQrForGate
  };
}));
