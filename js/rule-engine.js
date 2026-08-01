/**
 * flow-audit rule-engine.js
 *
 * Dependency-free rule (audience/segment) evaluation: AND/OR condition-tree
 * validation and evaluation, suppression lists, near-miss heuristics, and
 * rule-vs-rule conflict detection. Depends on csv-utils.js for coerceValue,
 * levenshtein, and escapeHtml.
 *
 * Works unmodified in Node (via module.exports, used by tests) and in the
 * browser (attaches to window.FlowAuditRules via a plain <script> tag —
 * load csv-utils.js first).
 *
 * IMPORTANT: this module evaluates rules as a point-in-time AUDIENCE
 * snapshot only. It has no concept of time, events, or re-entry logic.
 * See README.md for the full scope statement.
 */
(function (root, factory) {
  var csv = (typeof module === 'object' && module.exports) ? require('./csv-utils.js') : root.FlowAuditCsv;
  var mod = factory(csv);
  if (typeof module === 'object' && module.exports) {
    module.exports = mod;
  } else {
    root.FlowAuditRules = mod;
  }
})(typeof self !== 'undefined' ? self : this, function (csv) {
  'use strict';

  var coerceValue = csv.coerceValue;
  var levenshtein = csv.levenshtein;

  var MAX_CONDITIONS = 10;
  var MAX_DEPTH = 3;
  var SAMPLE_CAP = 25;
  var NEAR_MISS_CAP = 25;
  var OPERATORS = ['equals', 'contains', 'starts_with', '>', '<', 'is_empty', 'in-list'];

  // ---------------------------------------------------------------------
  // Condition tree: structure & validation
  // ---------------------------------------------------------------------

  /**
   * Node shapes:
   *   leaf:  { type: 'condition', id, field, operator, value, valueList }
   *   group: { type: 'group', op: 'AND'|'OR', children: [node, ...] }
   */

  function countConditionsAndDepth(node, depth) {
    depth = depth || 1;
    if (!node) return { count: 0, maxDepth: 0 };
    if (node.type === 'condition') return { count: 1, maxDepth: depth };
    var count = 0, maxDepth = depth;
    (node.children || []).forEach(function (child) {
      var res = countConditionsAndDepth(child, depth + 1);
      count += res.count;
      if (res.maxDepth > maxDepth) maxDepth = res.maxDepth;
    });
    return { count: count, maxDepth: maxDepth };
  }

  /** Validate a rule's condition tree against complexity caps. Returns { ok, error }. */
  function validateRuleTree(root) {
    if (!root) return { ok: false, error: 'Rule has no conditions.' };
    var stats = countConditionsAndDepth(root, 1);
    if (stats.count === 0) return { ok: false, error: 'Rule must have at least one condition.' };
    if (stats.count > MAX_CONDITIONS) {
      return { ok: false, error: 'Rule has ' + stats.count + ' conditions; the cap is ' + MAX_CONDITIONS + '.' };
    }
    if (stats.maxDepth > MAX_DEPTH) {
      return { ok: false, error: 'Rule nesting is ' + stats.maxDepth + ' levels deep; the cap is ' + MAX_DEPTH + '.' };
    }
    return { ok: true, count: stats.count, maxDepth: stats.maxDepth };
  }

  // ---------------------------------------------------------------------
  // Condition / tree evaluation
  // ---------------------------------------------------------------------

  /**
   * Evaluate a single leaf condition against a row. Returns boolean.
   *
   * `meta`, if passed, is an optional out-param object this function may
   * write `excluded = true` onto — used by evaluateNode to annotate the
   * trace when a numeric-operator comparison excluded a row because its
   * cell value wasn't numeric (see the '>'/'<' branch below), so callers
   * (results panel) can surface that exclusion instead of it being silent.
   */
  function evaluateLeaf(cond, row, fieldTypes, meta) {
    var type = (cond.valueType) || fieldTypes[cond.field] || 'string';
    var raw = row[cond.field];
    var cell = coerceValue(raw, type);

    if (cond.operator === 'is_empty') {
      return cell.empty;
    }
    if (cell.empty) return false; // no other operator matches an empty cell

    if (cond.operator === 'in-list') {
      var list = (cond.valueList || []).map(function (v) { return String(v).trim().toLowerCase(); }).filter(Boolean);
      var cellStr = String(cell.value).trim().toLowerCase();
      return list.indexOf(cellStr) !== -1;
    }

    if (type === 'number' || type === 'date') {
      var target = coerceValue(cond.value, type);
      if (target.empty || target.coerceFailed) return false;
      if (cond.operator === 'equals') return cell.value === target.value;
      if (cond.operator === '>') return cell.value > target.value;
      if (cond.operator === '<') return cell.value < target.value;
      // string-ish operators fall back to string comparison for non-string types
      var cs = String(raw), ts = String(cond.value);
      if (cond.operator === 'contains') return cs.toLowerCase().indexOf(ts.toLowerCase()) !== -1;
      if (cond.operator === 'starts_with') return cs.toLowerCase().indexOf(ts.toLowerCase()) === 0;
      return false;
    }

    // Field is typed 'string' overall (or explicitly overridden). '>' and
    // '<' are numeric-comparison operators — they must NOT silently fall
    // back to lexicographic string comparison just because the column's
    // *overall* inferred type is 'string' (which happens whenever a handful
    // of non-numeric sentinel values like "N/A" are mixed into an otherwise
    // numeric column). Instead, coerce each cell to a number individually:
    // if a given row's cell isn't numeric, that row is excluded from the
    // comparison (never a match, never coerced to 0) rather than compared
    // as text. This exclusion is surfaced via `meta` for the results panel.
    if (cond.operator === '>' || cond.operator === '<') {
      var numCell = coerceValue(raw, 'number');
      if (numCell.coerceFailed) {
        if (meta) meta.excluded = true;
        return false;
      }
      var numTarget = coerceValue(cond.value, 'number');
      if (numTarget.empty || numTarget.coerceFailed) return false;
      return cond.operator === '>' ? numCell.value > numTarget.value : numCell.value < numTarget.value;
    }

    // remaining string operators
    var cellStr2 = String(cell.value);
    var targetStr = String(cond.value === undefined || cond.value === null ? '' : cond.value);
    if (cond.operator === 'equals') return cellStr2 === targetStr;
    if (cond.operator === 'contains') return cellStr2.toLowerCase().indexOf(targetStr.toLowerCase()) !== -1;
    if (cond.operator === 'starts_with') return cellStr2.toLowerCase().indexOf(targetStr.toLowerCase()) === 0;
    return false;
  }

  /**
   * Evaluate a node against a row, collecting a flat trace of every leaf
   * condition visited and whether it was true, for highlighting/near-miss.
   */
  function evaluateNode(node, row, fieldTypes, trace) {
    if (node.type === 'condition') {
      var meta = {};
      var result = evaluateLeaf(node, row, fieldTypes, meta);
      trace.push({
        id: node.id, field: node.field, operator: node.operator, value: node.value, valueList: node.valueList,
        result: result, excludedByNumericCoercion: !!meta.excluded
      });
      return result;
    }
    var results = (node.children || []).map(function (child) {
      return evaluateNode(child, row, fieldTypes, trace);
    });
    if (node.op === 'OR') return results.some(Boolean);
    return results.every(Boolean); // AND (default)
  }

  /** Evaluate a rule's suppression clause. Returns true if row is suppressed (excluded). */
  function isSuppressed(rule, row) {
    var supp = rule.suppression;
    if (!supp || !supp.enabled || !supp.field) return false;
    var list = (supp.list || []).map(function (v) { return String(v).trim().toLowerCase(); }).filter(Boolean);
    if (list.length === 0) return false;
    var cellStr = String(row[supp.field] === undefined ? '' : row[supp.field]).trim().toLowerCase();
    if (cellStr === '') return false;
    return list.indexOf(cellStr) !== -1;
  }

  /**
   * Full evaluation of one rule against one row.
   * Returns { matched, suppressed, treeResult, trace }
   */
  function evaluateRuleForRow(rule, row, fieldTypes) {
    var trace = [];
    var treeResult = evaluateNode(rule.root, row, fieldTypes, trace);
    var suppressed = treeResult ? isSuppressed(rule, row) : false;
    return {
      matched: treeResult && !suppressed,
      suppressed: suppressed,
      treeResult: treeResult,
      trace: trace
    };
  }

  // ---------------------------------------------------------------------
  // Near-miss heuristics
  // ---------------------------------------------------------------------

  /**
   * For a row that did NOT match, determine if it qualifies as a near-miss
   * and by which heuristic. Two independent heuristics, each explicitly
   * labeled (never presented as exhaustive validation):
   *
   *  1. "fails-exactly-one": counting each leaf condition independently
   *     (flattened, ignoring AND/OR grouping), exactly one leaf evaluated
   *     false.
   *  2. "near-string-match": some leaf using equals/contains/starts_with on
   *     a string field has a target value within edit distance 1-2 of the
   *     cell's actual value (or matches case-insensitively), even if other
   *     heuristic conditions also hold.
   */
  function computeNearMiss(rule, row, fieldTypes, evalResult) {
    if (evalResult.treeResult) return null; // only for non-matches on the tree itself
    var trace = evalResult.trace;
    var falseLeaves = trace.filter(function (t) { return !t.result; });
    var reasons = [];

    if (trace.length > 1 && falseLeaves.length === 1) {
      reasons.push({
        heuristic: 'fails-exactly-one',
        label: 'Fails exactly 1 of ' + trace.length + ' conditions (each condition checked independently of AND/OR grouping)',
        leaf: falseLeaves[0]
      });
    }

    falseLeaves.forEach(function (leaf) {
      if (leaf.operator !== 'equals' && leaf.operator !== 'contains' && leaf.operator !== 'starts_with') return;
      var type = fieldTypes[leaf.field] || 'string';
      if (type !== 'string') return;
      var cellRaw = row[leaf.field];
      if (cellRaw === undefined || cellRaw === null || String(cellRaw).trim() === '') return;
      var cell = String(cellRaw).trim();
      var target = String(leaf.value === undefined || leaf.value === null ? '' : leaf.value).trim();
      if (target === '') return;
      if (cell.toLowerCase() === target.toLowerCase() && cell !== target) {
        reasons.push({
          heuristic: 'same-value-different-case',
          label: 'Field "' + leaf.field + '" matches "' + target + '" except for letter case',
          leaf: leaf
        });
        return;
      }
      var dist = levenshtein(cell.toLowerCase(), target.toLowerCase());
      if (dist >= 1 && dist <= 2) {
        reasons.push({
          heuristic: 'edit-distance-' + dist,
          label: 'Field "' + leaf.field + '" ("' + cell + '") differs from "' + target + '" by ' + dist + ' character' + (dist > 1 ? 's' : ''),
          leaf: leaf
        });
      }
    });

    if (reasons.length === 0) return null;
    return { reasons: reasons };
  }

  // ---------------------------------------------------------------------
  // Rule execution over a dataset
  // ---------------------------------------------------------------------

  /**
   * Run one rule against the full dataset.
   * Returns: { matchedCount, suppressedCount, sample: [...], nearMisses: [...], totalRows }
   */
  function runRule(rule, rows, fieldTypes, opts) {
    opts = opts || {};
    var sampleCap = opts.sampleCap || SAMPLE_CAP;
    var nearMissCap = opts.nearMissCap || NEAR_MISS_CAP;

    var sample = [];
    var nearMisses = [];
    var matchedCount = 0;
    var suppressedCount = 0;
    var matchedIndexes = [];
    var numericExclusionCount = 0;
    var numericExclusionFieldSet = {};

    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var evalResult = evaluateRuleForRow(rule, row, fieldTypes);

      var exclusionLeaves = evalResult.trace.filter(function (t) { return t.excludedByNumericCoercion; });
      if (exclusionLeaves.length > 0) {
        numericExclusionCount++;
        exclusionLeaves.forEach(function (t) { numericExclusionFieldSet[t.field] = true; });
      }

      if (evalResult.matched) {
        matchedCount++;
        matchedIndexes.push(i);
        if (sample.length < sampleCap) {
          sample.push({ rowIndex: i, row: row, trace: evalResult.trace });
        }
      } else {
        if (evalResult.suppressed) suppressedCount++;
        if (nearMisses.length < nearMissCap) {
          var nm = computeNearMiss(rule, row, fieldTypes, evalResult);
          if (nm) nearMisses.push({ rowIndex: i, row: row, reasons: nm.reasons });
        }
      }
    }

    return {
      ruleId: rule.id,
      totalRows: rows.length,
      matchedCount: matchedCount,
      suppressedCount: suppressedCount,
      sample: sample,
      sampleCapped: matchedCount > sample.length,
      nearMisses: nearMisses,
      nearMissCapped: nearMisses.length >= nearMissCap,
      matchedIndexes: matchedIndexes,
      // Rows where a '>' / '<' comparison was excluded (not string-compared,
      // not counted as a match) because the cell's value wasn't numeric.
      // Surfaced by the results panel so this is visible, not silent.
      numericExclusionCount: numericExclusionCount,
      numericExclusionFields: Object.keys(numericExclusionFieldSet)
    };
  }

  /**
   * Compute a symmetric conflict matrix of contact overlap between every
   * pair of active rules, given each rule's runRule() result.
   * Returns array of { ruleAId, ruleBId, overlapCount, aCount, bCount }.
   */
  function computeConflictMatrix(ruleResults) {
    var pairs = [];
    for (var i = 0; i < ruleResults.length; i++) {
      for (var j = i + 1; j < ruleResults.length; j++) {
        var a = ruleResults[i], b = ruleResults[j];
        var setB = {};
        b.matchedIndexes.forEach(function (idx) { setB[idx] = true; });
        var overlap = 0;
        a.matchedIndexes.forEach(function (idx) { if (setB[idx]) overlap++; });
        pairs.push({
          ruleAId: a.ruleId,
          ruleBId: b.ruleId,
          overlapCount: overlap,
          aCount: a.matchedIndexes.length,
          bCount: b.matchedIndexes.length
        });
      }
    }
    return pairs;
  }

  return {
    MAX_CONDITIONS: MAX_CONDITIONS,
    MAX_DEPTH: MAX_DEPTH,
    SAMPLE_CAP: SAMPLE_CAP,
    NEAR_MISS_CAP: NEAR_MISS_CAP,
    OPERATORS: OPERATORS,
    countConditionsAndDepth: countConditionsAndDepth,
    validateRuleTree: validateRuleTree,
    evaluateLeaf: evaluateLeaf,
    evaluateNode: evaluateNode,
    isSuppressed: isSuppressed,
    evaluateRuleForRow: evaluateRuleForRow,
    computeNearMiss: computeNearMiss,
    runRule: runRule,
    computeConflictMatrix: computeConflictMatrix
  };
});
