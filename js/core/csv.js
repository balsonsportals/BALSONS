/* BALSONS Enterprise Command Portal v2027 — RFC-4180 Safe CSV Exporter (Phase 1)
 * Fixes v3.0 gate.html literal '\\n' bug & adds formula-injection protection.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BHLS = root.BHLS || {};
    root.BHLS.csv = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR), even after leading spaces
  function neutralizeCell(val) {
    var s = val == null ? '' : String(val);
    if (s && /^\s*[=+\-@\t\r]/.test(s)) {
      // Allow legitimate negative pure numbers like -42 or -12.5
      if (!/^\s*-\d+(\.\d+)?\s*$/.test(s)) {
        return "'" + s;
      }
    }
    return s;
  }

  function escapeCsvCell(val) {
    var s = neutralizeCell(val);
    if (/[",\r\n]/.test(s)) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return '"' + s + '"';
  }

  function buildCSV(headers, rows) {
    var all = [headers].concat(rows || []);
    return all.map(function (row) {
      return row.map(escapeCsvCell).join(',');
    }).join('\n');
  }

  function downloadCSV(filename, headers, rows) {
    var csvText = '\uFEFF' + buildCSV(headers, rows); // UTF-8 BOM for Excel Hindi/₹ support
    var blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    return csvText;
  }

  return {
    neutralizeCell: neutralizeCell,
    escapeCsvCell: escapeCsvCell,
    buildCSV: buildCSV,
    downloadCSV: downloadCSV
  };
}));
