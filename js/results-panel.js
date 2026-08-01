/**
 * flow-audit results-panel.js
 *
 * Renders per-rule audit results (matched count, capped sample table with
 * the matching clause highlighted per row, and a labeled near-miss list)
 * plus the rule-by-rule conflict matrix. Browser-only; depends on
 * FlowAuditRules (rule-engine.js), FlowAuditCsv (csv-utils.js), and App
 * (state.js).
 */
(function () {
  'use strict';

  var App = window.App;
  var rulesLib = window.FlowAuditRules;
  var csvLib = window.FlowAuditCsv;
  var esc = csvLib.escapeHtml;

  var OPERATOR_TEXT = {
    equals: 'equals', contains: 'contains', starts_with: 'starts with',
    '>': '>', '<': '<', is_empty: 'is empty', 'in-list': 'is one of'
  };

  function clauseText(leaf) {
    var valPart = leaf.operator === 'is_empty' ? '' :
      leaf.operator === 'in-list' ? ' [' + (leaf.valueList || []).join(', ') + ']' :
      ' "' + leaf.value + '"';
    return leaf.field + ' ' + (OPERATOR_TEXT[leaf.operator] || leaf.operator) + valPart;
  }

  function displayValue(headers, row, h) {
    return row[h] === '' || row[h] === undefined ? '' : String(row[h]);
  }

  function renderSampleTable(rule, result) {
    var ds = App.state.dataset;
    if (result.matchedCount === 0) {
      return '<div class="empty-state"><div class="big">&#128683;</div><strong>Zero contacts match this rule</strong>' +
        'Check the near-misses tab &mdash; a typo or an overly strict AND condition often explains a surprise-zero result.</div>';
    }
    var headers = ds.headers;
    var trueFieldsByRow = result.sample.map(function (s) {
      var fields = {};
      s.trace.forEach(function (t) { if (t.result) fields[t.field] = true; });
      return fields;
    });
    var clauseSummaries = result.sample.map(function (s) {
      return s.trace.filter(function (t) { return t.result; }).map(clauseText).join('; ');
    });
    var head = '<tr>' + headers.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '<th>Matched clause(s)</th></tr>';
    var body = result.sample.map(function (s, i) {
      var cells = headers.map(function (h) {
        var v = displayValue(headers, s.row, h);
        var hit = trueFieldsByRow[i][h];
        return '<td>' + (hit ? '<mark class="hit">' + esc(v) + '</mark>' : esc(v)) + '</td>';
      }).join('');
      return '<tr>' + cells + '<td>' + esc(clauseSummaries[i]) + '</td></tr>';
    }).join('');
    var capNote = result.sampleCapped ?
      '<p class="cap-note">Showing first ' + result.sample.length + ' of ' + result.matchedCount + ' matches (sample capped at ' + rulesLib.SAMPLE_CAP + ' rows).</p>' : '';
    return '<div class="data-table-wrap"><table class="data-table"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>' + capNote;
  }

  function renderNearMisses(rule, result) {
    if (result.nearMisses.length === 0) {
      return '<div class="empty-state"><div class="big">&#10003;</div><strong>No near-misses found</strong>' +
        'Nobody failed by just one condition, an edit-distance-1-2 typo, or a case mismatch, using the heuristics below. This is not exhaustive validation.</div>';
    }
    var ds = App.state.dataset;
    var idField = ds.headers[0];
    var items = result.nearMisses.map(function (nm) {
      var reasons = nm.reasons.map(function (r) { return '<span class="reason">' + esc(r.label) + '</span>'; }).join('');
      var idVal = displayValue(ds.headers, nm.row, idField);
      return '<div class="nearmiss-item"><strong>' + esc(idVal || '(row ' + (nm.rowIndex + 1) + ')') + '</strong>' +
        '<div>' + reasons + '</div></div>';
    }).join('');
    var capNote = result.nearMissCapped ?
      '<p class="cap-note">Showing up to ' + rulesLib.NEAR_MISS_CAP + ' near-misses (there may be more).</p>' : '';
    return '<p class="cap-note">Heuristic aid, not exhaustive validation — see the labeled reason on each contact below.</p>' + items + capNote;
  }

  function renderRuleResult(rule) {
    var validation = rulesLib.validateRuleTree(rule.root);
    if (!validation.ok) {
      return '<div class="panel"><h3>' + esc(rule.name) + '</h3><div class="empty-state"><div class="big">&#9888;</div>' +
        '<strong>Fix this rule to see results</strong>' + esc(validation.error) + '</div></div>';
    }
    var result = App.state.results[rule.id];
    if (!result) return '';
    var tabId = 'tabs-' + rule.id;
    var numericExclusionNote = result.numericExclusionCount > 0 ?
      '<p class="cap-note field-error">&#9888; ' + result.numericExclusionCount + ' row(s) excluded from a &gt;/&lt; comparison on ' +
      esc(result.numericExclusionFields.join(', ')) + ' because that cell’s value wasn’t numeric (e.g. "N/A") &mdash; ' +
      'excluded from matching, never string-compared or treated as 0.</p>' : '';
    return (
      '<div class="panel" data-result-rule-id="' + rule.id + '">' +
      '<div class="panel-head"><div><h3>' + esc(rule.name) + '</h3>' +
      (rule.actionLabel ? '<div class="sub">Action: ' + esc(rule.actionLabel) + '</div>' : '<div class="sub">No action label set</div>') +
      '</div>' + (rule.active ? '<span class="pill ok">active</span>' : '<span class="pill muted">inactive (excluded from conflict matrix)</span>') + '</div>' +
      numericExclusionNote +
      '<div class="result-summary">' +
      '<div><div class="big-num">' + result.matchedCount + '</div><div class="big-lbl">matched of ' + result.totalRows + '</div></div>' +
      '<div><div class="big-num">' + result.suppressedCount + '</div><div class="big-lbl">suppressed</div></div>' +
      '<div><div class="big-num">' + result.nearMisses.length + (result.nearMissCapped ? '+' : '') + '</div><div class="big-lbl">near-misses shown</div></div>' +
      '</div>' +
      '<div class="tabs" data-tabgroup="' + tabId + '">' +
      '<button type="button" class="tab-btn active" data-tab="sample">Sample matches</button>' +
      '<button type="button" class="tab-btn" data-tab="nearmiss">Near-misses</button>' +
      '</div>' +
      '<div class="tab-panel active" data-tabpanel="sample">' + renderSampleTable(rule, result) + '</div>' +
      '<div class="tab-panel" data-tabpanel="nearmiss">' + renderNearMisses(rule, result) + '</div>' +
      '</div>'
    );
  }

  function overlapClass(overlap, aCount, bCount) {
    if (overlap === 0) return 'overlap-none';
    var ratio = overlap / Math.max(1, Math.min(aCount, bCount));
    if (ratio >= 0.5) return 'overlap-heavy';
    return 'overlap-some';
  }

  function renderConflictMatrix() {
    var container = document.getElementById('conflict-container');
    var validRules = App.state.rules.filter(function (r) {
      return r.active && rulesLib.validateRuleTree(r.root).ok && App.state.results[r.id];
    });
    if (!App.state.dataset) {
      container.innerHTML = '<div class="empty-state"><div class="big">&#128260;</div><strong>Import data and add rules to see overlap</strong>' +
        'The conflict matrix shows how many contacts two active rules would both fire for.</div>';
      return;
    }
    if (validRules.length < 2) {
      container.innerHTML = '<div class="empty-state"><div class="big">&#128260;</div><strong>Add a second active rule to compare overlap</strong>' +
        'The conflict matrix needs at least 2 active, valid rules to compute pairwise contact overlap.</div>';
      return;
    }
    var results = validRules.map(function (r) { return App.state.results[r.id]; });
    var matrix = rulesLib.computeConflictMatrix(results);
    var lookup = {};
    matrix.forEach(function (m) { lookup[m.ruleAId + '|' + m.ruleBId] = m; lookup[m.ruleBId + '|' + m.ruleAId] = m; });

    var head = '<tr><th>&nbsp;</th>' + validRules.map(function (r) { return '<th>' + esc(r.name) + '</th>'; }).join('') + '</tr>';
    var body = validRules.map(function (rowRule, i) {
      var cells = validRules.map(function (colRule, j) {
        if (i === j) return '<td class="diag">' + App.state.results[rowRule.id].matchedCount + '</td>';
        var m = lookup[rowRule.id + '|' + colRule.id];
        if (!m) return '<td>—</td>';
        var cls = overlapClass(m.overlapCount, m.aCount, m.bCount);
        return '<td class="overlap-cell ' + cls + '">' + m.overlapCount + '</td>';
      }).join('');
      return '<tr><th>' + esc(rowRule.name) + '</th>' + cells + '</tr>';
    }).join('');

    container.innerHTML =
      '<div class="conflict-table-wrap"><table class="conflict-table"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>' +
      '<p class="cap-note">Diagonal = that rule’s own matched count. Off-diagonal = contacts both rules would match right now, a candidate for double-enrollment. Only active, valid rules are compared.</p>';
  }

  function renderResults() {
    var container = document.getElementById('results-container');
    if (!App.state.dataset) {
      container.innerHTML = '<div class="empty-state"><div class="big">&#128202;</div><strong>Results will appear here</strong>' +
        'Import contacts and add at least one rule to see matched counts, a sample table, and near-misses.</div>';
      renderConflictMatrix();
      return;
    }
    if (App.state.rules.length === 0) {
      container.innerHTML = '<div class="empty-state"><div class="big">&#128202;</div><strong>No rules to audit yet</strong>' +
        'Add a rule above, or load the sample rules, to see who it would match.</div>';
      renderConflictMatrix();
      return;
    }
    container.innerHTML = App.state.rules.map(renderRuleResult).join('');
    renderConflictMatrix();
  }

  function onTabClick(e) {
    var btn = e.target.closest('.tab-btn');
    if (!btn) return;
    var tabs = btn.parentElement;
    var panelHost = tabs.parentElement;
    Array.prototype.forEach.call(tabs.querySelectorAll('.tab-btn'), function (b) { b.classList.remove('active'); });
    btn.classList.add('active');
    var which = btn.getAttribute('data-tab');
    Array.prototype.forEach.call(panelHost.querySelectorAll('.tab-panel'), function (p) {
      p.classList.toggle('active', p.getAttribute('data-tabpanel') === which);
    });
  }

  function init() {
    document.getElementById('results-container').addEventListener('click', onTabClick);
  }

  App.renderResults = renderResults;
  App.initResultsPanel = init;
})();
