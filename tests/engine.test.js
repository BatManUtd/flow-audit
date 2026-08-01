'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const csv = require('../js/csv-utils.js');
const rules = require('../js/rule-engine.js');
const engine = Object.assign({}, csv, rules);

// -----------------------------------------------------------------------
// CSV validation guardrail #1: reject empty files, require header row,
// handle missing cells, cap rows with truncation notice, warn on dupes.
// -----------------------------------------------------------------------

test('rejects an empty file', () => {
  const res = engine.parseAndValidateCsv('');
  assert.equal(res.ok, false);
  assert.match(res.error, /empty/i);
});

test('rejects whitespace-only file', () => {
  const res = engine.parseAndValidateCsv('   \n  \n');
  assert.equal(res.ok, false);
});

test('rejects a header-only file (no data rows)', () => {
  const res = engine.parseAndValidateCsv('name,email\n');
  assert.equal(res.ok, false);
  assert.match(res.error, /no data rows/i);
});

test('parses a basic CSV with headers and rows', () => {
  const csv = 'name,email\nAlice,alice@x.com\nBob,bob@x.com';
  const res = engine.parseAndValidateCsv(csv);
  assert.equal(res.ok, true);
  assert.deepEqual(res.headers, ['name', 'email']);
  assert.equal(res.rows.length, 2);
  assert.equal(res.rows[0].name, 'Alice');
});

test('handles null/missing cells without crashing', () => {
  const csv = 'name,email,age\nAlice,,30\nBob,bob@x.com';
  const res = engine.parseAndValidateCsv(csv);
  assert.equal(res.ok, true);
  assert.equal(res.rows[0].email, '');
  assert.equal(res.rows[1].age, ''); // missing trailing column
});

test('caps ingested rows and produces a visible truncation warning', () => {
  let csv = 'name\n';
  for (let i = 0; i < 5; i++) csv += 'row' + i + '\n';
  const res = engine.parseAndValidateCsv(csv, { maxRows: 3 });
  assert.equal(res.ok, true);
  assert.equal(res.importedRowCount, 3);
  assert.equal(res.truncated, true);
  assert.ok(res.warnings.some((w) => /only the first 3/i.test(w)));
});

test('warns on duplicate headers and renames the later one', () => {
  const csv = 'name,name,email\nA,B,a@x.com';
  const res = engine.parseAndValidateCsv(csv);
  assert.equal(res.ok, true);
  assert.ok(res.warnings.some((w) => /duplicate header/i.test(w)));
  assert.equal(res.headers[1], 'name_2');
});

test('handles quoted fields with embedded commas and newlines', () => {
  const csv = 'name,note\n"Doe, Jane","line1\nline2"';
  const res = engine.parseAndValidateCsv(csv);
  assert.equal(res.ok, true);
  assert.equal(res.rows[0].name, 'Doe, Jane');
  assert.equal(res.rows[0].note, 'line1\nline2');
});

test('handles escaped double-quotes inside quoted fields', () => {
  const csv = 'name\n"She said ""hi"""';
  const res = engine.parseAndValidateCsv(csv);
  assert.equal(res.rows[0].name, 'She said "hi"');
});

// -----------------------------------------------------------------------
// Guardrail #2: escape/sanitize CSV cell values before DOM insertion.
// -----------------------------------------------------------------------

test('escapeHtml neutralizes script and markup injection', () => {
  const dangerous = '<script>alert(1)</script>';
  const out = engine.escapeHtml(dangerous);
  assert.doesNotMatch(out, /<script>/);
  assert.match(out, /&lt;script&gt;/);
});

test('escapeHtml handles quotes, ampersands, null/undefined', () => {
  assert.equal(engine.escapeHtml('a & b " c \' d'), 'a &amp; b &quot; c &#39; d');
  assert.equal(engine.escapeHtml(null), '');
  assert.equal(engine.escapeHtml(undefined), '');
});

// -----------------------------------------------------------------------
// Type inference & coercion (guardrail #7: explicit, visible-override coercion)
// -----------------------------------------------------------------------

test('infers number, date, and string column types', () => {
  assert.equal(engine.inferColumnType(['1', '2', '3']), 'number');
  assert.equal(engine.inferColumnType(['2024-01-01', '2024-02-02']), 'date');
  assert.equal(engine.inferColumnType(['abc', 'def']), 'string');
  assert.equal(engine.inferColumnType(['1', 'abc']), 'string'); // mixed -> string
});

test('inferColumnType treats all-empty column as string', () => {
  assert.equal(engine.inferColumnType(['', '', '']), 'string');
});

test('inferFieldTypes builds a type map from headers/rows', () => {
  const headers = ['age', 'name'];
  const rows = [{ age: '10', name: 'a' }, { age: '20', name: 'b' }];
  const types = engine.inferFieldTypes(headers, rows);
  assert.equal(types.age, 'number');
  assert.equal(types.name, 'string');
});

test('coerceValue distinguishes "10" (string) from 10 (number) per declared type', () => {
  const asString = engine.coerceValue('10', 'string');
  const asNumber = engine.coerceValue('10', 'number');
  assert.equal(asString.value, '10');
  assert.equal(asNumber.value, 10);
  assert.notEqual(asString.value, asNumber.value);
});

test('coerceValue flags empty cells and failed numeric coercion', () => {
  assert.equal(engine.coerceValue('', 'number').empty, true);
  assert.equal(engine.coerceValue('not-a-number', 'number').coerceFailed, true);
});

// -----------------------------------------------------------------------
// Levenshtein distance (near-miss heuristic building block)
// -----------------------------------------------------------------------

test('levenshtein computes edit distance correctly', () => {
  assert.equal(engine.levenshtein('gmail.com', 'gmial.com'), 2);
  assert.equal(engine.levenshtein('abc', 'abc'), 0);
  assert.equal(engine.levenshtein('abc', 'abcd'), 1);
  assert.equal(engine.levenshtein('', 'abc'), 3);
});

// -----------------------------------------------------------------------
// Guardrail #4: rule complexity caps (max conditions, max nesting depth)
// -----------------------------------------------------------------------

function leaf(id, field, operator, value) {
  return { type: 'condition', id, field, operator, value };
}
function group(op, children) {
  return { type: 'group', op, children };
}

test('validateRuleTree accepts a simple valid rule', () => {
  const root = group('AND', [leaf('c1', 'status', 'equals', 'active')]);
  const res = engine.validateRuleTree(root);
  assert.equal(res.ok, true);
  assert.equal(res.count, 1);
});

test('validateRuleTree rejects a rule with zero conditions', () => {
  const root = group('AND', []);
  const res = engine.validateRuleTree(root);
  assert.equal(res.ok, false);
});

test('validateRuleTree rejects more than MAX_CONDITIONS leaves', () => {
  const children = [];
  for (let i = 0; i < engine.MAX_CONDITIONS + 1; i++) {
    children.push(leaf('c' + i, 'f', 'equals', 'v'));
  }
  const root = group('AND', children);
  const res = engine.validateRuleTree(root);
  assert.equal(res.ok, false);
  assert.match(res.error, /cap is 10/);
});

test('validateRuleTree rejects nesting deeper than MAX_DEPTH', () => {
  // depth 1: root group, depth 2: child group, depth 3: grandchild group,
  // depth 4: leaf -> exceeds cap of 3
  const root = group('AND', [group('OR', [group('AND', [leaf('c1', 'f', 'equals', 'v')])])]);
  const res = engine.validateRuleTree(root);
  assert.equal(res.ok, false);
  assert.match(res.error, /nesting/i);
});

test('validateRuleTree accepts nesting exactly at MAX_DEPTH', () => {
  const root = group('AND', [group('OR', [leaf('c1', 'f', 'equals', 'v')])]);
  const res = engine.validateRuleTree(root);
  assert.equal(res.ok, true);
  assert.equal(res.maxDepth, 3);
});

// -----------------------------------------------------------------------
// Condition evaluation: each operator
// -----------------------------------------------------------------------

const fieldTypes = { status: 'string', score: 'number', joined: 'date', email: 'string' };

test('operator: equals (string, case-sensitive)', () => {
  const row = { status: 'Active' };
  assert.equal(engine.evaluateLeaf(leaf('c', 'status', 'equals', 'Active'), row, fieldTypes), true);
  assert.equal(engine.evaluateLeaf(leaf('c', 'status', 'equals', 'active'), row, fieldTypes), false);
});

test('operator: equals (number)', () => {
  const row = { score: '10' };
  assert.equal(engine.evaluateLeaf(leaf('c', 'score', 'equals', '10'), row, fieldTypes), true);
  assert.equal(engine.evaluateLeaf(leaf('c', 'score', 'equals', '10.0'), row, fieldTypes), true);
  assert.equal(engine.evaluateLeaf(leaf('c', 'score', 'equals', '11'), row, fieldTypes), false);
});

test('operator: contains', () => {
  const row = { email: 'alice@example.com' };
  assert.equal(engine.evaluateLeaf(leaf('c', 'email', 'contains', 'example'), row, fieldTypes), true);
  assert.equal(engine.evaluateLeaf(leaf('c', 'email', 'contains', 'yahoo'), row, fieldTypes), false);
});

test('operator: starts_with', () => {
  const row = { email: 'alice@example.com' };
  assert.equal(engine.evaluateLeaf(leaf('c', 'email', 'starts_with', 'alice'), row, fieldTypes), true);
  assert.equal(engine.evaluateLeaf(leaf('c', 'email', 'starts_with', 'bob'), row, fieldTypes), false);
});

test('operator: > and < (numeric)', () => {
  const row = { score: '50' };
  assert.equal(engine.evaluateLeaf(leaf('c', 'score', '>', '10'), row, fieldTypes), true);
  assert.equal(engine.evaluateLeaf(leaf('c', 'score', '<', '10'), row, fieldTypes), false);
  assert.equal(engine.evaluateLeaf(leaf('c', 'score', '>', '100'), row, fieldTypes), false);
});

test('operator: > and < (date)', () => {
  const row = { joined: '2024-06-01' };
  assert.equal(engine.evaluateLeaf(leaf('c', 'joined', '>', '2024-01-01'), row, fieldTypes), true);
  assert.equal(engine.evaluateLeaf(leaf('c', 'joined', '<', '2024-01-01'), row, fieldTypes), false);
});

test('operator: is_empty', () => {
  assert.equal(engine.evaluateLeaf(leaf('c', 'status', 'is_empty'), { status: '' }, fieldTypes), true);
  assert.equal(engine.evaluateLeaf(leaf('c', 'status', 'is_empty'), { status: 'x' }, fieldTypes), false);
  assert.equal(engine.evaluateLeaf(leaf('c', 'status', 'is_empty'), {}, fieldTypes), true);
});

test('operator: in-list is case-insensitive and trims', () => {
  const cond = { id: 'c', field: 'status', operator: 'in-list', valueList: [' Active ', 'Trial'] };
  assert.equal(engine.evaluateLeaf(cond, { status: 'active' }, fieldTypes), true);
  assert.equal(engine.evaluateLeaf(cond, { status: 'TRIAL' }, fieldTypes), true);
  assert.equal(engine.evaluateLeaf(cond, { status: 'churned' }, fieldTypes), false);
});

test('non-empty operators never match an empty cell', () => {
  assert.equal(engine.evaluateLeaf(leaf('c', 'status', 'contains', ''), { status: '' }, fieldTypes), false);
  assert.equal(engine.evaluateLeaf(leaf('c', 'score', '>', '0'), { score: '' }, fieldTypes), false);
});

// -----------------------------------------------------------------------
// Tree evaluation: AND/OR nesting
// -----------------------------------------------------------------------

test('AND group requires all children true', () => {
  const root = group('AND', [leaf('c1', 'status', 'equals', 'active'), leaf('c2', 'score', '>', '10')]);
  const trace = [];
  assert.equal(engine.evaluateNode(root, { status: 'active', score: '20' }, fieldTypes, trace), true);
  assert.equal(engine.evaluateNode(root, { status: 'active', score: '5' }, fieldTypes, []), false);
});

test('OR group requires at least one child true', () => {
  const root = group('OR', [leaf('c1', 'status', 'equals', 'active'), leaf('c2', 'score', '>', '10')]);
  assert.equal(engine.evaluateNode(root, { status: 'inactive', score: '20' }, fieldTypes, []), true);
  assert.equal(engine.evaluateNode(root, { status: 'inactive', score: '5' }, fieldTypes, []), false);
});

test('nested AND/OR evaluates correctly', () => {
  // (status=active) AND (score>50 OR email contains vip)
  const root = group('AND', [
    leaf('c1', 'status', 'equals', 'active'),
    group('OR', [leaf('c2', 'score', '>', '50'), leaf('c3', 'email', 'contains', 'vip')])
  ]);
  assert.equal(engine.evaluateNode(root, { status: 'active', score: '10', email: 'vip@x.com' }, fieldTypes, []), true);
  assert.equal(engine.evaluateNode(root, { status: 'active', score: '10', email: 'x@x.com' }, fieldTypes, []), false);
});

// -----------------------------------------------------------------------
// Suppression list
// -----------------------------------------------------------------------

test('suppression list excludes otherwise-matching contacts', () => {
  const rule = {
    id: 'r1',
    root: group('AND', [leaf('c1', 'status', 'equals', 'active')]),
    suppression: { enabled: true, field: 'email', list: ['blocked@x.com'] }
  };
  const suppressedRow = { status: 'active', email: 'blocked@x.com' };
  const okRow = { status: 'active', email: 'ok@x.com' };
  const res1 = engine.evaluateRuleForRow(rule, suppressedRow, fieldTypes);
  const res2 = engine.evaluateRuleForRow(rule, okRow, fieldTypes);
  assert.equal(res1.matched, false);
  assert.equal(res1.suppressed, true);
  assert.equal(res2.matched, true);
});

test('suppression list is a no-op when disabled or empty', () => {
  const rule = {
    id: 'r1',
    root: group('AND', [leaf('c1', 'status', 'equals', 'active')]),
    suppression: { enabled: false, field: 'email', list: ['x@x.com'] }
  };
  const res = engine.evaluateRuleForRow(rule, { status: 'active', email: 'x@x.com' }, fieldTypes);
  assert.equal(res.matched, true);
});

// -----------------------------------------------------------------------
// Near-miss heuristics (guardrail #8: heuristic must be labeled)
// -----------------------------------------------------------------------

test('near-miss: fails-exactly-one is flagged and labeled with the count', () => {
  const rule = { id: 'r1', root: group('AND', [
    leaf('c1', 'status', 'equals', 'active'),
    leaf('c2', 'score', '>', '10')
  ]) };
  const row = { status: 'active', score: '5' }; // fails only c2
  const evalResult = engine.evaluateRuleForRow(rule, row, fieldTypes);
  const nm = engine.computeNearMiss(rule, row, fieldTypes, evalResult);
  assert.ok(nm);
  assert.ok(nm.reasons.some((r) => r.heuristic === 'fails-exactly-one'));
  assert.match(nm.reasons.find((r) => r.heuristic === 'fails-exactly-one').label, /fails exactly 1 of 2 conditions/i);
});

test('near-miss: same-value-different-case is labeled explicitly', () => {
  const rule = { id: 'r1', root: group('AND', [leaf('c1', 'status', 'equals', 'Active')]) };
  const row = { status: 'active' };
  const evalResult = engine.evaluateRuleForRow(rule, row, fieldTypes);
  const nm = engine.computeNearMiss(rule, row, fieldTypes, evalResult);
  assert.ok(nm);
  assert.ok(nm.reasons.some((r) => r.heuristic === 'same-value-different-case'));
});

test('near-miss: edit-distance heuristic catches a 1-2 char typo', () => {
  const rule = { id: 'r1', root: group('AND', [leaf('c1', 'email', 'equals', 'alice@gmail.com')]) };
  const row = { email: 'alice@gmial.com' }; // transposed letters, distance 2
  const evalResult = engine.evaluateRuleForRow(rule, row, fieldTypes);
  const nm = engine.computeNearMiss(rule, row, fieldTypes, evalResult);
  assert.ok(nm);
  assert.ok(nm.reasons.some((r) => /^edit-distance-/.test(r.heuristic)));
});

test('near-miss returns null for a matching row', () => {
  const rule = { id: 'r1', root: group('AND', [leaf('c1', 'status', 'equals', 'active')]) };
  const row = { status: 'active' };
  const evalResult = engine.evaluateRuleForRow(rule, row, fieldTypes);
  assert.equal(engine.computeNearMiss(rule, row, fieldTypes, evalResult), null);
});

test('near-miss returns null when 3+ conditions fail with no string near-match', () => {
  const rule = { id: 'r1', root: group('AND', [
    leaf('c1', 'status', 'equals', 'active'),
    leaf('c2', 'score', '>', '100'),
    leaf('c3', 'email', 'contains', 'vip')
  ]) };
  const row = { status: 'totally-different', score: '1', email: 'nope@x.com' };
  const evalResult = engine.evaluateRuleForRow(rule, row, fieldTypes);
  assert.equal(engine.computeNearMiss(rule, row, fieldTypes, evalResult), null);
});

// -----------------------------------------------------------------------
// runRule + conflict matrix (integration-level)
// -----------------------------------------------------------------------

function buildDataset() {
  const headers = ['name', 'status', 'score', 'email'];
  const rows = [
    { name: 'Alice', status: 'active', score: '80', email: 'alice@x.com' },
    { name: 'Bob', status: 'active', score: '5', email: 'bob@x.com' },
    { name: 'Cara', status: 'trial', score: '90', email: 'cara@x.com' },
    { name: 'Dee', status: 'churned', score: '0', email: 'dee@x.com' }
  ];
  const types = engine.inferFieldTypes(headers, rows);
  return { headers, rows, types };
}

test('runRule counts matches, builds a capped sample, and reports totals', () => {
  const { rows, types } = buildDataset();
  const rule = { id: 'r1', root: group('AND', [leaf('c1', 'status', 'equals', 'active')]) };
  const res = engine.runRule(rule, rows, types);
  assert.equal(res.matchedCount, 2);
  assert.equal(res.totalRows, 4);
  assert.equal(res.sample.length, 2);
});

test('runRule respects the sample cap', () => {
  const { rows, types } = buildDataset();
  const rule = { id: 'r1', root: group('AND', [leaf('c1', 'score', '>', '-1')]) }; // matches all 4
  const res = engine.runRule(rule, rows, types, { sampleCap: 2 });
  assert.equal(res.matchedCount, 4);
  assert.equal(res.sample.length, 2);
  assert.equal(res.sampleCapped, true);
});

test('computeConflictMatrix reports pairwise overlap between rules', () => {
  const { rows, types } = buildDataset();
  const ruleA = { id: 'A', root: group('AND', [leaf('c1', 'status', 'equals', 'active')]) }; // Alice, Bob
  const ruleB = { id: 'B', root: group('AND', [leaf('c1', 'score', '>', '10')]) }; // Alice, Cara
  const resA = engine.runRule(ruleA, rows, types);
  const resB = engine.runRule(ruleB, rows, types);
  const matrix = engine.computeConflictMatrix([resA, resB]);
  assert.equal(matrix.length, 1);
  assert.equal(matrix[0].overlapCount, 1); // Alice only
  assert.equal(matrix[0].aCount, 2);
  assert.equal(matrix[0].bCount, 2);
});

test('computeConflictMatrix returns empty array for zero or one active rule', () => {
  const { rows, types } = buildDataset();
  const ruleA = { id: 'A', root: group('AND', [leaf('c1', 'status', 'equals', 'active')]) };
  const resA = engine.runRule(ruleA, rows, types);
  assert.deepEqual(engine.computeConflictMatrix([]), []);
  assert.deepEqual(engine.computeConflictMatrix([resA]), []);
});

test('computeConflictMatrix covers three rules with all pairwise combinations', () => {
  const { rows, types } = buildDataset();
  const ruleA = { id: 'A', root: group('AND', [leaf('c1', 'status', 'equals', 'active')]) };
  const ruleB = { id: 'B', root: group('AND', [leaf('c1', 'score', '>', '10')]) };
  const ruleC = { id: 'C', root: group('AND', [leaf('c1', 'status', 'equals', 'churned')]) };
  const results = [ruleA, ruleB, ruleC].map((r) => engine.runRule(r, rows, types));
  const matrix = engine.computeConflictMatrix(results);
  assert.equal(matrix.length, 3); // A-B, A-C, B-C
});
