/**
 * flow-audit csv-panel.js
 *
 * Handles CSV import (file picker + drag/drop + "Load sample data"),
 * renders the data-summary panel, and the per-field type-override table.
 * Browser-only; depends on FlowAuditCsv (csv-utils.js) and App (state.js).
 */
(function () {
  'use strict';

  var App = window.App;
  var csvLib = window.FlowAuditCsv;

  function esc(v) { return csvLib.escapeHtml(v); }

  function applyDataset(text, fileName) {
    var parsed = csvLib.parseAndValidateCsv(text);
    var summaryEl = document.getElementById('csv-summary');
    if (!parsed.ok) {
      App.state.dataset = null;
      summaryEl.innerHTML =
        '<div class="empty-state"><div class="big">&#9888;</div>' +
        '<strong>Could not import this file</strong>' + esc(parsed.error) + '</div>';
      window.App.onDatasetChanged();
      return;
    }
    App.state.dataset = {
      headers: parsed.headers,
      rows: parsed.rows,
      warnings: parsed.warnings,
      truncated: parsed.truncated,
      originalRowCount: parsed.originalRowCount,
      importedRowCount: parsed.importedRowCount,
      fileName: fileName
    };
    App.state.inferredTypes = csvLib.inferFieldTypes(parsed.headers, parsed.rows);
    App.state.typeOverrides = {};
    App.state.fieldTypes = Object.assign({}, App.state.inferredTypes);
    renderCsvSummary();
    window.App.onDatasetChanged();
  }

  function renderCsvSummary() {
    var summaryEl = document.getElementById('csv-summary');
    var ds = App.state.dataset;
    if (!ds) {
      summaryEl.innerHTML =
        '<div class="empty-state"><div class="big">&#128193;</div>' +
        '<strong>No contacts imported yet</strong>Import a CSV with a header row, or click ' +
        '&ldquo;Load sample data&rdquo; above to try flow-audit instantly with 420 synthetic contacts.</div>';
      return;
    }
    var warningsHtml = '';
    if (ds.warnings.length) {
      warningsHtml = '<ul class="warning-list">' + ds.warnings.map(function (w) {
        return '<li>' + esc(w) + '</li>';
      }).join('') + '</ul>';
    }
    summaryEl.innerHTML =
      '<div class="datagrid">' +
        stat(ds.importedRowCount, 'Contacts imported') +
        stat(ds.headers.length, 'Columns detected') +
        stat(ds.warnings.length, 'Import warnings') +
        stat(ds.fileName ? esc(ds.fileName) : '—', 'Source file') +
      '</div>' + warningsHtml +
      '<table class="fields-table"><thead><tr><th>Column</th><th>Sample value</th><th>Detected type</th><th>Use as</th></tr></thead><tbody>' +
      ds.headers.map(renderFieldRow).join('') +
      '</tbody></table>' +
      '<p class="cap-note">Rows above ' + csvLib.MAX_ROWS.toLocaleString() + ' are truncated on import. Type overrides affect how conditions compare this column’s values.</p>';

    Array.prototype.forEach.call(summaryEl.querySelectorAll('select[data-field]'), function (sel) {
      sel.addEventListener('change', function () {
        var field = sel.getAttribute('data-field');
        App.state.typeOverrides[field] = sel.value;
        App.state.fieldTypes[field] = sel.value;
        window.App.onDatasetChanged();
      });
    });
  }

  function stat(value, label) {
    return '<div class="stat"><div class="num">' + value + '</div><div class="lbl">' + esc(label) + '</div></div>';
  }

  function renderFieldRow(header) {
    var ds = App.state.dataset;
    var sampleVal = '';
    for (var i = 0; i < ds.rows.length; i++) {
      if (ds.rows[i][header] !== '') { sampleVal = ds.rows[i][header]; break; }
    }
    var inferred = App.state.inferredTypes[header];
    var current = App.state.fieldTypes[header];
    var types = ['string', 'number', 'date'];
    var options = types.map(function (t) {
      return '<option value="' + t + '"' + (t === current ? ' selected' : '') + '>' + t + '</option>';
    }).join('');
    var overridden = App.state.typeOverrides[header] && App.state.typeOverrides[header] !== inferred;
    return '<tr><td><code>' + esc(header) + '</code></td>' +
      '<td>' + (sampleVal === '' ? '<span class="cap-note">(empty)</span>' : esc(String(sampleVal).slice(0, 40))) + '</td>' +
      '<td>' + esc(inferred) + (overridden ? ' <span class="pill muted">overridden</span>' : '') + '</td>' +
      '<td><select data-field="' + esc(header) + '">' + options + '</select></td></tr>';
  }

  function readFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () { applyDataset(String(reader.result), file.name); };
    reader.onerror = function () {
      document.getElementById('csv-summary').innerHTML =
        '<div class="empty-state"><div class="big">&#9888;</div><strong>Could not read this file</strong>Please try again.</div>';
    };
    reader.readAsText(file);
  }

  function init() {
    var fileInput = document.getElementById('file-input');
    var dropzone = document.getElementById('dropzone');
    var loadSampleBtn = document.getElementById('load-sample-btn');
    var pickFileBtn = document.getElementById('pick-file-btn');

    pickFileBtn.addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', function () {
      if (fileInput.files && fileInput.files[0]) readFile(fileInput.files[0]);
    });

    ['dragenter', 'dragover'].forEach(function (evt) {
      dropzone.addEventListener(evt, function (e) {
        e.preventDefault(); e.stopPropagation(); dropzone.classList.add('drag');
      });
    });
    ['dragleave', 'drop'].forEach(function (evt) {
      dropzone.addEventListener(evt, function (e) {
        e.preventDefault(); e.stopPropagation(); dropzone.classList.remove('drag');
      });
    });
    dropzone.addEventListener('drop', function (e) {
      var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) readFile(file);
    });

    loadSampleBtn.addEventListener('click', function () {
      applyDataset(window.FlowAuditSampleData.csvText, 'sample-contacts.csv (bundled)');
      window.App.loadSampleRules();
    });

    renderCsvSummary();
  }

  App.renderCsvSummary = renderCsvSummary;
  App.initCsvPanel = init;
})();
