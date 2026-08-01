/**
 * flow-audit state.js
 *
 * Shared in-memory application state and small helpers used across the
 * browser-only UI modules (csv-panel.js, rule-builder.js, results-panel.js,
 * app.js). Not used by the Node test suite. No persistence — state is lost
 * on page reload by design (this is a single local HTML file, not a saved
 * rule library).
 */
(function () {
  'use strict';

  var App = window.App = window.App || {};

  App.state = {
    dataset: null,        // { headers, rows, warnings, truncated, originalRowCount, importedRowCount, fileName }
    fieldTypes: {},        // header -> 'string'|'number'|'date' (after overrides applied)
    inferredTypes: {},     // header -> inferred type, before override
    typeOverrides: {},     // header -> user-chosen type override
    rules: [],              // array of rule objects
    results: {}             // ruleId -> runRule() result
  };

  var uidCounter = 0;
  App.uid = function (prefix) {
    uidCounter += 1;
    return prefix + '_' + Date.now().toString(36) + '_' + uidCounter;
  };

  /** Build a fresh, empty rule with a single blank condition. */
  App.makeBlankRule = function () {
    var firstField = (App.state.dataset && App.state.dataset.headers[0]) || '';
    return {
      id: App.uid('rule'),
      name: 'New audience rule',
      actionLabel: '',
      active: true,
      root: {
        type: 'group',
        id: App.uid('grp'),
        op: 'AND',
        children: [
          { type: 'condition', id: App.uid('c'), field: firstField, operator: 'equals', value: '' }
        ]
      },
      suppression: { enabled: false, field: '', listRaw: '' }
    };
  };

  App.makeBlankCondition = function () {
    var firstField = (App.state.dataset && App.state.dataset.headers[0]) || '';
    return { type: 'condition', id: App.uid('c'), field: firstField, operator: 'equals', value: '' };
  };

  App.makeBlankGroup = function () {
    return {
      type: 'group', id: App.uid('grp'), op: 'AND',
      children: [App.makeBlankCondition()]
    };
  };

  /** Depth-first search for a node by id within a rule's tree. Returns {node, parent} or null. */
  App.findNode = function (root, id, parent) {
    if (root.id === id) return { node: root, parent: parent || null };
    if (root.type === 'group') {
      for (var i = 0; i < root.children.length; i++) {
        var found = App.findNode(root.children[i], id, root);
        if (found) return found;
      }
    }
    return null;
  };

  /** Remove a node by id from a rule's tree. No-op if it is the root. */
  App.removeNode = function (rule, id) {
    if (rule.root.id === id) return false;
    var found = App.findNode(rule.root, id, null);
    if (!found || !found.parent) return false;
    var idx = found.parent.children.indexOf(found.node);
    if (idx !== -1) found.parent.children.splice(idx, 1);
    return true;
  };

  App.getRuleById = function (id) {
    return App.state.rules.filter(function (r) { return r.id === id; })[0] || null;
  };
})();
