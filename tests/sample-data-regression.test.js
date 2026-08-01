'use strict';

/**
 * Regression test for a CRITICAL bug found via adversarial QA:
 *
 * The bundled sample CSV seeds 6 "lead_score" cells with "N/A" to exercise
 * robustness. That poisoned inferColumnType()'s all-or-nothing rule, typing
 * the whole "lead_score" column as 'string' instead of 'number'. With the
 * column typed 'string', evaluateLeaf()'s '>' operator fell back to
 * lexicographic string comparison ('8' > '50' is true as strings), so the
 * bundled "High-intent MQLs (opted in)" preset rule (lead_score > 50)
 * silently miscounted low-scoring leads (contact_ids C0001, C0022, C0039,
 * C0283 — lead_score 6, 8, 9, 9) as matches: 17 instead of the numerically
 * correct 13.
 *
 * This test loads the ACTUAL bundled sample data + the ACTUAL bundled
 * preset rule (not a synthetic minimal fixture) so this class of bug can
 * never silently regress: it would only be caught by exercising the app's
 * own headline "Load sample data" demo path end to end.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const csv = require('../js/csv-utils.js');
const rules = require('../js/rule-engine.js');
const sampleData = require('../js/sample-data.js');
const sampleRules = require('../js/sample-rules.js');

const KNOWN_LOW_SCORE_IDS = ['C0001', 'C0022', 'C0039', 'C0283'];

function loadBundledDataset() {
  const parsed = csv.parseAndValidateCsv(sampleData.csvText);
  assert.equal(parsed.ok, true, 'bundled sample CSV must parse successfully');
  const fieldTypes = csv.inferFieldTypes(parsed.headers, parsed.rows);
  return { rows: parsed.rows, fieldTypes: fieldTypes };
}

test('bundled sample CSV\'s lead_score column is inferred as "string" (mixed with N/A sentinels)', () => {
  // This is the root condition that triggers the bug class: a column that
  // is mostly numeric but not *purely* numeric infers to 'string'. The fix
  // must not depend on changing this inference — it must make numeric
  // operators correct regardless of it.
  const { fieldTypes } = loadBundledDataset();
  assert.equal(fieldTypes.lead_score, 'string');
});

test('"High-intent MQLs (opted in)" preset rule matches exactly 13 contacts against bundled sample data', () => {
  const { rows, fieldTypes } = loadBundledDataset();
  const rule = sampleRules.buildSampleRules()[0];
  assert.equal(rule.name, 'High-intent MQLs (opted in)');

  const result = rules.runRule(rule, rows, fieldTypes);

  assert.equal(result.matchedCount, 13);
});

test('low-scoring leads with N/A-poisoned lead_score type are never counted as high-intent MQLs', () => {
  const { rows, fieldTypes } = loadBundledDataset();
  const rule = sampleRules.buildSampleRules()[0];
  const result = rules.runRule(rule, rows, fieldTypes);
  const matchedIds = result.matchedIndexes.map((i) => rows[i].contact_id);

  KNOWN_LOW_SCORE_IDS.forEach((id) => {
    assert.equal(matchedIds.includes(id), false, id + ' (low lead_score) must not match lead_score > 50');
  });
});

test('numeric-coercion exclusions on lead_score are counted and surfaced, not silent', () => {
  const { rows, fieldTypes } = loadBundledDataset();
  const rule = sampleRules.buildSampleRules()[0];
  const result = rules.runRule(rule, rows, fieldTypes);

  // The 6 seeded "N/A" lead_score rows must be visibly excluded from the
  // '>' comparison, not silently string-compared and not silently dropped
  // with no trace.
  assert.equal(result.numericExclusionCount, 6);
  assert.ok(result.numericExclusionFields.includes('lead_score'));
});

test('evaluateLeaf never coerces a non-numeric cell to 0 for a numeric operator', () => {
  // Direct unit check on the mechanism: a string-typed field with a
  // non-numeric cell must be excluded (false), never treated as 0 (which
  // would wrongly match "> -1" style rules) and never string-compared.
  const cond = { id: 'c1', field: 'lead_score', operator: '>', value: '50' };
  const fieldTypes = { lead_score: 'string' };
  assert.equal(rules.evaluateLeaf(cond, { lead_score: 'N/A' }, fieldTypes), false);

  const condLow = { id: 'c2', field: 'lead_score', operator: '>', value: '-1' };
  assert.equal(rules.evaluateLeaf(condLow, { lead_score: 'N/A' }, fieldTypes), false);
});
