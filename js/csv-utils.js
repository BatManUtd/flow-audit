/**
 * flow-audit csv-utils.js
 *
 * Dependency-free CSV parsing/validation, HTML escaping, type inference and
 * coercion, and a bounded Levenshtein distance used by the near-miss
 * heuristics in rule-engine.js.
 *
 * Works unmodified in Node (via module.exports, used by tests) and in the
 * browser (attaches to window.FlowAuditCsv via a plain <script> tag).
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = mod;
  } else {
    root.FlowAuditCsv = mod;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MAX_ROWS = 10000;

  // ---------------------------------------------------------------------
  // Escaping / sanitization
  // ---------------------------------------------------------------------

  /** Escape a value for safe insertion into HTML text content or attributes. */
  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    var s = String(value);
    return s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ---------------------------------------------------------------------
  // CSV parsing
  // ---------------------------------------------------------------------

  /**
   * Parse RFC4180-ish CSV text into records (array of string arrays).
   * Handles quoted fields, embedded commas/newlines, and "" escaped quotes.
   */
  function parseCsvRecords(text) {
    var records = [];
    var row = [];
    var field = '';
    var inQuotes = false;
    var i = 0;
    var len = text.length;

    function pushField() {
      row.push(field);
      field = '';
    }
    function pushRow() {
      pushField();
      records.push(row);
      row = [];
    }

    while (i < len) {
      var ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i += 2;
            continue;
          }
          inQuotes = false;
          i++;
          continue;
        }
        field += ch;
        i++;
        continue;
      }
      if (ch === '"') {
        inQuotes = true;
        i++;
        continue;
      }
      if (ch === ',') {
        pushField();
        i++;
        continue;
      }
      if (ch === '\r') {
        i++;
        continue;
      }
      if (ch === '\n') {
        pushRow();
        i++;
        continue;
      }
      field += ch;
      i++;
    }
    // final field/row (if any content remains, or file didn't end with newline)
    if (field.length > 0 || row.length > 0) {
      pushRow();
    }
    // drop fully-empty trailing records (e.g. trailing blank line)
    while (records.length > 0) {
      var last = records[records.length - 1];
      if (last.length === 1 && last[0] === '') {
        records.pop();
      } else {
        break;
      }
    }
    return records;
  }

  /**
   * Validate + parse a CSV file's text into a structured dataset.
   * Returns { ok, error, headers, rows, warnings, truncated, originalRowCount }
   * rows: array of plain objects keyed by header.
   */
  function parseAndValidateCsv(text, opts) {
    opts = opts || {};
    var maxRows = opts.maxRows || MAX_ROWS;
    var warnings = [];

    if (!text || !text.trim()) {
      return { ok: false, error: 'The file is empty. Import a CSV with a header row and at least one data row.' };
    }

    var records = parseCsvRecords(text);
    if (records.length === 0) {
      return { ok: false, error: 'No rows could be parsed from this file.' };
    }

    var rawHeaders = records[0].map(function (h) { return (h || '').trim(); });
    if (rawHeaders.length === 0 || rawHeaders.every(function (h) { return h === ''; })) {
      return { ok: false, error: 'The first row has no column headers. The first row of the CSV must be a header row.' };
    }

    // duplicate header detection (case-insensitive)
    var seen = {};
    var headers = [];
    rawHeaders.forEach(function (h, idx) {
      var name = h === '' ? 'column_' + (idx + 1) : h;
      var key = name.toLowerCase();
      if (seen[key] !== undefined) {
        warnings.push('Duplicate header "' + name + '" found at column ' + (idx + 1) + ' — later column renamed to avoid collisions.');
        var n = 2;
        var candidate = name + '_' + n;
        while (seen[candidate.toLowerCase()] !== undefined) {
          n++;
          candidate = name + '_' + n;
        }
        name = candidate;
      }
      seen[name.toLowerCase()] = true;
      headers.push(name);
    });

    var dataRecords = records.slice(1);
    var originalRowCount = dataRecords.length;
    if (originalRowCount === 0) {
      return { ok: false, error: 'The file has a header row but no data rows.' };
    }

    var truncated = false;
    if (dataRecords.length > maxRows) {
      truncated = true;
      dataRecords = dataRecords.slice(0, maxRows);
    }

    var rows = dataRecords.map(function (rec) {
      var obj = {};
      headers.forEach(function (h, idx) {
        var v = rec[idx];
        obj[h] = (v === undefined || v === null) ? '' : v;
      });
      return obj;
    });

    if (truncated) {
      warnings.push('File had ' + originalRowCount + ' data rows; only the first ' + maxRows + ' were imported.');
    }

    return {
      ok: true,
      headers: headers,
      rows: rows,
      warnings: warnings,
      truncated: truncated,
      originalRowCount: originalRowCount,
      importedRowCount: rows.length
    };
  }

  // ---------------------------------------------------------------------
  // Type inference & coercion
  // ---------------------------------------------------------------------

  var DATE_RE = /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/;

  function looksNumeric(v) {
    if (v === '' || v === null || v === undefined) return false;
    return /^-?\d+(\.\d+)?$/.test(String(v).trim());
  }
  function looksDate(v) {
    if (v === '' || v === null || v === undefined) return false;
    return DATE_RE.test(String(v).trim()) && !isNaN(Date.parse(String(v).trim()));
  }

  /** Infer a column's type from its non-empty sample values. */
  function inferColumnType(values) {
    var nonEmpty = values.filter(function (v) { return v !== '' && v !== null && v !== undefined; });
    if (nonEmpty.length === 0) return 'string';
    var numCount = 0, dateCount = 0;
    nonEmpty.forEach(function (v) {
      if (looksNumeric(v)) numCount++;
      else if (looksDate(v)) dateCount++;
    });
    if (numCount === nonEmpty.length) return 'number';
    if (dateCount === nonEmpty.length) return 'date';
    return 'string';
  }

  /** Infer types for every header in a dataset. Returns { header: type }. */
  function inferFieldTypes(headers, rows, sampleSize) {
    sampleSize = sampleSize || 500;
    var types = {};
    var sample = rows.slice(0, sampleSize);
    headers.forEach(function (h) {
      var values = sample.map(function (r) { return r[h]; });
      types[h] = inferColumnType(values);
    });
    return types;
  }

  /** Coerce a raw cell string into the given type for comparison. Never throws. */
  function coerceValue(value, type) {
    if (value === null || value === undefined) return { value: null, empty: true };
    var s = String(value);
    var trimmed = s.trim();
    if (trimmed === '') return { value: null, empty: true };
    if (type === 'number') {
      var n = parseFloat(trimmed);
      if (isNaN(n)) return { value: s, empty: false, coerceFailed: true };
      return { value: n, empty: false };
    }
    if (type === 'date') {
      var t = Date.parse(trimmed);
      if (isNaN(t)) return { value: s, empty: false, coerceFailed: true };
      return { value: t, empty: false };
    }
    return { value: s, empty: false };
  }

  // ---------------------------------------------------------------------
  // Levenshtein edit distance (bounded, for near-miss heuristics)
  // ---------------------------------------------------------------------

  function levenshtein(a, b) {
    a = String(a);
    b = String(b);
    var al = a.length, bl = b.length;
    if (al === 0) return bl;
    if (bl === 0) return al;
    var prev = new Array(bl + 1);
    var curr = new Array(bl + 1);
    for (var j = 0; j <= bl; j++) prev[j] = j;
    for (var i = 1; i <= al; i++) {
      curr[0] = i;
      for (var jj = 1; jj <= bl; jj++) {
        var cost = a[i - 1] === b[jj - 1] ? 0 : 1;
        curr[jj] = Math.min(prev[jj] + 1, curr[jj - 1] + 1, prev[jj - 1] + cost);
      }
      var tmp = prev; prev = curr; curr = tmp;
    }
    return prev[bl];
  }

  return {
    MAX_ROWS: MAX_ROWS,
    escapeHtml: escapeHtml,
    parseCsvRecords: parseCsvRecords,
    parseAndValidateCsv: parseAndValidateCsv,
    inferColumnType: inferColumnType,
    inferFieldTypes: inferFieldTypes,
    coerceValue: coerceValue,
    levenshtein: levenshtein
  };
});
