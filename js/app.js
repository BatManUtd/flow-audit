/**
 * flow-audit app.js
 *
 * Bootstraps the page: wires panel init functions together and owns the
 * recompute pipeline (rule tree -> runRule -> conflict matrix -> render).
 * Browser-only; depends on all other js/*.js modules being loaded first.
 */
(function () {
  'use strict';

  var App = window.App;
  var rulesLib = window.FlowAuditRules;

  /** Re-run every valid rule against the current dataset and re-render results. */
  App.recompute = function () {
    if (!App.state.dataset) {
      App.state.results = {};
      App.renderResults();
      return;
    }
    var results = {};
    App.state.rules.forEach(function (rule) {
      var validation = rulesLib.validateRuleTree(rule.root);
      if (!validation.ok) return; // invalid rules are skipped, not evaluated
      results[rule.id] = rulesLib.runRule(rule, App.state.dataset.rows, App.state.fieldTypes);
    });
    App.state.results = results;
    App.renderResults();
  };

  /** Called after a CSV import (new file or sample data) changes the dataset. */
  App.onDatasetChanged = function () {
    App.renderRules(); // field pickers must reflect the new headers
    App.recompute();
  };

  document.addEventListener('DOMContentLoaded', function () {
    App.initCsvPanel();
    App.initRuleBuilder();
    App.initResultsPanel();
    App.recompute();
  });
})();
