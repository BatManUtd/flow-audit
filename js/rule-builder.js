/**
 * flow-audit rule-builder.js
 *
 * Renders and wires the audience-rule builder: rule cards, the recursive
 * AND/OR condition tree, per-condition field/operator/value pickers
 * (populated only from the imported CSV's real headers), the optional
 * suppression-list block, and complexity-cap feedback. Uses one delegated
 * click/change/input listener on the rules container instead of per-node
 * listeners, so the tree can be freely re-rendered from state.
 *
 * Browser-only; depends on FlowAuditRules (rule-engine.js), FlowAuditCsv
 * (csv-utils.js), and App (state.js).
 */
(function () {
  'use strict';

  var App = window.App;
  var rulesLib = window.FlowAuditRules;
  var csvLib = window.FlowAuditCsv;
  var esc = csvLib.escapeHtml;

  var OPERATOR_LABELS = {
    equals: 'equals', contains: 'contains', starts_with: 'starts with',
    '>': '> greater than', '<': '< less than', is_empty: 'is empty', 'in-list': 'in list'
  };

  function fieldOptions(selected) {
    var headers = (App.state.dataset && App.state.dataset.headers) || [];
    if (headers.length === 0) return '<option value="">(import a CSV first)</option>';
    return headers.map(function (h) {
      return '<option value="' + esc(h) + '"' + (h === selected ? ' selected' : '') + '>' + esc(h) + '</option>';
    }).join('');
  }

  function operatorOptions(selected) {
    return rulesLib.OPERATORS.map(function (op) {
      return '<option value="' + op + '"' + (op === selected ? ' selected' : '') + '>' + esc(OPERATOR_LABELS[op]) + '</option>';
    }).join('');
  }

  function renderCondition(node) {
    var valueField = '';
    if (node.operator === 'is_empty') {
      valueField = '<span class="cap-note" style="padding:0 4px;">no value needed</span>';
    } else if (node.operator === 'in-list') {
      var listStr = (node.valueList || []).join(', ');
      valueField = '<input class="value-input" data-role="value-list" data-node-id="' + node.id + '" placeholder="comma-separated values" value="' + esc(listStr) + '">';
    } else {
      valueField = '<input class="value-input" data-role="value" data-node-id="' + node.id + '" placeholder="value" value="' + esc(node.value || '') + '">';
    }
    return (
      '<div class="condition-row" data-node-id="' + node.id + '">' +
      '<select class="field-select" data-role="field" data-node-id="' + node.id + '">' + fieldOptions(node.field) + '</select>' +
      '<select data-role="operator" data-node-id="' + node.id + '">' + operatorOptions(node.operator) + '</select>' +
      valueField +
      '<button type="button" class="icon-btn" data-action="remove-node" data-node-id="' + node.id + '" title="Remove condition">&#10005;</button>' +
      '</div>'
    );
  }

  function renderGroup(node, depth, isRoot) {
    var childrenHtml = node.children.map(function (child) {
      return child.type === 'group' ? renderGroup(child, depth + 1, false) : renderCondition(child);
    }).join('');
    var canNest = depth < rulesLib.MAX_DEPTH;
    return (
      '<div class="node-group" data-node-id="' + node.id + '">' +
      '<div class="node-group-head">' +
      'Match' +
      '<select class="op-select" data-role="group-op" data-node-id="' + node.id + '">' +
      '<option value="AND"' + (node.op === 'AND' ? ' selected' : '') + '>ALL (AND)</option>' +
      '<option value="OR"' + (node.op === 'OR' ? ' selected' : '') + '>ANY (OR)</option>' +
      '</select> of:' +
      (isRoot ? '' : ' <button type="button" class="icon-btn" data-action="remove-node" data-node-id="' + node.id + '" title="Remove group">&#10005;</button>') +
      '</div>' +
      childrenHtml +
      '<div style="display:flex;gap:6px;margin-top:4px;">' +
      '<button type="button" class="mini-add" data-action="add-condition" data-node-id="' + node.id + '">+ condition</button>' +
      (canNest ? '<button type="button" class="mini-add" data-action="add-group" data-node-id="' + node.id + '">+ nested group</button>' : '') +
      '</div></div>'
    );
  }

  function renderSuppression(rule) {
    var supp = rule.suppression;
    return (
      '<div class="suppression-box">' +
      '<label><input type="checkbox" data-role="supp-enabled" data-rule-id="' + rule.id + '"' + (supp.enabled ? ' checked' : '') + '> Suppress contacts whose value is in a list (e.g. do-not-contact)</label>' +
      (supp.enabled ?
        '<div class="suppression-fields">' +
        '<select data-role="supp-field" data-rule-id="' + rule.id + '">' + fieldOptions(supp.field) + '</select>' +
        '<textarea data-role="supp-list" data-rule-id="' + rule.id + '" rows="2" placeholder="One value per line or comma-separated">' + esc(supp.listRaw || '') + '</textarea>' +
        '</div>' : '') +
      '</div>'
    );
  }

  function complexityPill(rule) {
    var stats = rulesLib.countConditionsAndDepth(rule.root, 1);
    var ok = stats.count <= rulesLib.MAX_CONDITIONS && stats.maxDepth <= rulesLib.MAX_DEPTH && stats.count > 0;
    return '<span class="pill ' + (ok ? 'ok' : 'bad') + '">' + stats.count + '/' + rulesLib.MAX_CONDITIONS + ' conditions &middot; ' +
      stats.maxDepth + '/' + rulesLib.MAX_DEPTH + ' levels</span>';
  }

  function renderRuleCard(rule) {
    var validation = rulesLib.validateRuleTree(rule.root);
    var errorHtml = validation.ok ? '' : '<div class="field-error">' + esc(validation.error) + '</div>';
    return (
      '<div class="rule-card" data-rule-id="' + rule.id + '">' +
      '<div class="rule-card-head">' +
      '<div style="flex:1;min-width:200px;">' +
      '<input class="rule-name-input" data-role="name" data-rule-id="' + rule.id + '" value="' + esc(rule.name) + '">' +
      '<input class="rule-action-input" data-role="action" data-rule-id="' + rule.id + '" placeholder="Action label, e.g. Enroll in nurture sequence" value="' + esc(rule.actionLabel) + '">' +
      '</div>' +
      '<div class="rule-meta">' +
      '<label class="toggle-active"><input type="checkbox" data-role="active" data-rule-id="' + rule.id + '"' + (rule.active ? ' checked' : '') + '> Active</label>' +
      complexityPill(rule) +
      '<button type="button" class="icon-btn" data-action="delete-rule" data-rule-id="' + rule.id + '" title="Delete rule">&#128465;</button>' +
      '</div></div>' +
      '<div class="tree">' + renderGroup(rule.root, 1, true) + '</div>' +
      errorHtml +
      renderSuppression(rule) +
      '</div>'
    );
  }

  function render() {
    var container = document.getElementById('rules-container');
    var rules = App.state.rules;
    if (!App.state.dataset) {
      container.innerHTML =
        '<div class="empty-state"><div class="big">&#128295;</div><strong>Import contacts to start building rules</strong>' +
        'Field pickers below are populated from your CSV’s real headers &mdash; there is nothing to configure until data is loaded.</div>';
      return;
    }
    if (rules.length === 0) {
      container.innerHTML =
        '<div class="empty-state"><div class="big">&#128203;</div><strong>No audience rules yet</strong>' +
        'Click &ldquo;Add rule&rdquo; to define who a rule would match, or use &ldquo;Load sample data&rdquo; for 3 ready-made examples.</div>';
      return;
    }
    container.innerHTML = rules.map(renderRuleCard).join('');
  }

  // ---- mutation helpers -------------------------------------------------

  function withRule(id, fn) {
    var rule = App.getRuleById(id);
    if (!rule) return;
    fn(rule);
    render();
    window.App.recompute();
  }

  function withNode(ruleId, nodeId, fn) {
    var rule = App.getRuleById(ruleId);
    if (!rule) return;
    var found = App.findNode(rule.root, nodeId, null);
    if (!found) return;
    fn(found.node, rule);
    render();
    window.App.recompute();
  }

  function onClick(e) {
    var btn = e.target.closest('[data-action]');
    if (!btn) return;
    var action = btn.getAttribute('data-action');
    var nodeId = btn.getAttribute('data-node-id');
    var ruleId = btn.getAttribute('data-rule-id');

    if (action === 'delete-rule') {
      App.state.rules = App.state.rules.filter(function (r) { return r.id !== ruleId; });
      delete App.state.results[ruleId];
      render();
      window.App.recompute();
      return;
    }
    var card = btn.closest('.rule-card');
    var owningRuleId = card ? card.getAttribute('data-rule-id') : null;
    if (!owningRuleId) return;

    if (action === 'add-condition') {
      withNode(owningRuleId, nodeId, function (node, rule) {
        var stats = rulesLib.countConditionsAndDepth(rule.root, 1);
        if (node.type === 'group' && stats.count < rulesLib.MAX_CONDITIONS) node.children.push(App.makeBlankCondition());
      });
    } else if (action === 'add-group') {
      withNode(owningRuleId, nodeId, function (node, rule) {
        var stats = rulesLib.countConditionsAndDepth(rule.root, 1);
        if (node.type === 'group' && stats.count < rulesLib.MAX_CONDITIONS) node.children.push(App.makeBlankGroup());
      });
    } else if (action === 'remove-node') {
      var rule = App.getRuleById(owningRuleId);
      if (rule) {
        App.removeNode(rule, nodeId);
        render();
        window.App.recompute();
      }
    }
  }

  function onChange(e) {
    var el = e.target;
    var role = el.getAttribute('data-role');
    if (!role) return;
    var nodeId = el.getAttribute('data-node-id');
    var ruleId = el.getAttribute('data-rule-id');

    if (role === 'name') withRule(ruleId, function (r) { r.name = el.value; });
    else if (role === 'action') withRule(ruleId, function (r) { r.actionLabel = el.value; });
    else if (role === 'active') withRule(ruleId, function (r) { r.active = el.checked; });
    else if (role === 'supp-enabled') withRule(ruleId, function (r) { r.suppression.enabled = el.checked; });
    else if (role === 'supp-field') withRule(ruleId, function (r) { r.suppression.field = el.value; });
    else if (role === 'supp-list') withRule(ruleId, function (r) {
      r.suppression.listRaw = el.value;
      r.suppression.list = el.value.split(/[\n,]/).map(function (s) { return s.trim(); }).filter(Boolean);
    });
    else if (role === 'group-op') {
      var card = el.closest('.rule-card');
      var rid = card.getAttribute('data-rule-id');
      withNode(rid, nodeId, function (node) { node.op = el.value; });
    } else if (role === 'field') {
      var card2 = el.closest('.rule-card');
      withNode(card2.getAttribute('data-rule-id'), nodeId, function (node) { node.field = el.value; });
    } else if (role === 'operator') {
      var card3 = el.closest('.rule-card');
      withNode(card3.getAttribute('data-rule-id'), nodeId, function (node) { node.operator = el.value; });
    } else if (role === 'value') {
      var card4 = el.closest('.rule-card');
      withNode(card4.getAttribute('data-rule-id'), nodeId, function (node) { node.value = el.value; });
    } else if (role === 'value-list') {
      var card5 = el.closest('.rule-card');
      withNode(card5.getAttribute('data-rule-id'), nodeId, function (node) {
        node.valueList = el.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      });
    }
  }

  // Live typing (data-role name/action/value/value-list/supp-list) must NOT
  // trigger a full container re-render — that would rebuild the DOM and
  // steal focus mid-keystroke. Mutate state directly and only recompute
  // results; the tree/rule-card DOM catches up on the next click/change.
  function onTextInput(e) {
    var el = e.target;
    var role = el.getAttribute('data-role');
    var nodeId = el.getAttribute('data-node-id');
    var ruleId = el.getAttribute('data-rule-id');
    var card = el.closest('.rule-card');
    var owningRuleId = ruleId || (card && card.getAttribute('data-rule-id'));
    var rule = owningRuleId && App.getRuleById(owningRuleId);
    if (!rule) return;

    if (role === 'name') rule.name = el.value;
    else if (role === 'action') rule.actionLabel = el.value;
    else if (role === 'supp-list') {
      rule.suppression.listRaw = el.value;
      rule.suppression.list = el.value.split(/[\n,]/).map(function (s) { return s.trim(); }).filter(Boolean);
    } else if (role === 'value' || role === 'value-list') {
      var found = App.findNode(rule.root, nodeId, null);
      if (!found) return;
      if (role === 'value') found.node.value = el.value;
      else found.node.valueList = el.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    } else {
      return;
    }
    window.App.recompute();
  }

  function init() {
    var container = document.getElementById('rules-container');
    container.addEventListener('click', onClick);
    container.addEventListener('change', onChange);
    container.addEventListener('input', onTextInput);

    document.getElementById('add-rule-btn').addEventListener('click', function () {
      App.state.rules.push(App.makeBlankRule());
      render();
      window.App.recompute();
    });

    render();
  }

  App.loadSampleRules = function () {
    App.state.rules = window.FlowAuditSampleRules.buildSampleRules();
    render();
    window.App.recompute();
  };

  App.renderRules = render;
  App.initRuleBuilder = init;
})();
