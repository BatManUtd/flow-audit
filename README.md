# flow-audit

A dry-run simulator for marketing automation **audience rules**. Import a
contacts CSV, build AND/OR condition rules against the CSV's real fields, and
see exactly which contacts match, why, which contacts almost matched, and
where two rules would double-enroll the same person — before you turn
anything on in production.

## Who this is for

Marketing ops managers and demand-gen leads who build trigger/segment rules
in HubSpot, Marketo, or Customer.io and have no safe, offline way to test a
new rule against a real (or realistic) contact export before it goes live.
"Enable it and watch what happens" is not a test plan when the downside is
emailing the wrong 4,000 people or double-enrolling someone in two
conflicting campaigns.

## What this is **not**

flow-audit is a **point-in-time audience snapshot simulator**, not a
connection to any live system and not a trigger/event-timing simulator:

- It does **not** connect to HubSpot, Marketo, Customer.io, or any other
  platform. There are no API calls, no network requests, and no accounts.
  Everything runs from the CSV you import, in this browser tab.
- It does **not** simulate time, event streams, delays, or workflow
  re-entry logic. A CSV snapshot has no concept of "when." If your real
  rule is date/event-based ("3 days after form submit"), this tool can only
  tell you who currently satisfies the *field conditions* you translate
  into a rule here — not what would happen over time.
- It already existed in your ESP: this is not trying to out-do HubSpot's
  workflow enrollment preview or Marketo's Smart List live count. The point
  is the things those live previews don't give you: a capped, inspectable
  sample of *exactly which rows and which clause* matched, an explicitly
  labeled near-miss list, and a rule-vs-rule conflict/overlap matrix — all
  computed offline, deterministically, and re-runnable against a fixed
  snapshot so two people looking at the same CSV get the same answer.

## How to open it

No build step, no server, no install. Just open the file:

```
open index.html
```

...or double-click `index.html` in Finder/Explorer, or drag it into a
browser tab. If your browser blocks `file://` access to something (rare —
this app makes no network or file-system calls beyond the CSV you pick),
serve the folder locally instead:

```
python3 -m http.server 8000
# then open http://localhost:8000
```

## Sample-data walkthrough

1. Click **Load sample data** (top right). This instantly populates:
   - A bundled, synthetic 420-contact CSV (`data/sample-contacts.csv`) with
     14 columns (`lifecycle_stage`, `plan`, `lead_score`, `email_opt_in`,
     etc.) and deliberately-seeded edge cases: blank emails, blank
     company/lead_score, mixed-case duplicates, and near-duplicate email
     typos (e.g. `gmial.com`).
   - 3 example rules:
     - **High-intent MQLs (opted in)** — `lifecycle_stage = mql` AND
       `lead_score > 50` AND `email_opt_in = true`.
     - **Enterprise or Pro customers, active recently** — nested OR/AND:
       (`plan = enterprise` OR `plan = pro`) AND `lifecycle_stage =
       customer`, with a suppression list on the `notes` field.
     - **Cold leads missing key data** — OR group flagging contacts with a
       blank `email`, `lead_score`, or `company` (a data-hygiene rule, not
       a send rule — see its action label).
2. Each rule renders a result card: **matched count**, a capped sample
   table (25 rows) with the exact cell(s) that satisfied a condition
   highlighted, and a **Near-misses** tab.
3. Scroll to **4. Conflict matrix** to see pairwise contact overlap between
   all *active* rules — e.g. how many contacts both the MQL rule and the
   Enterprise/Pro rule would currently fire for.
4. Edit any rule (add a condition, flip AND to OR, change a value) and
   watch results recompute instantly, still against the same frozen
   snapshot.

## Building your own rules

1. **Import contacts** — drag a CSV onto the dropzone or choose a file.
   The first row must be a header row. Column type (string / number /
   date) is auto-detected from a sample of values and shown per-column;
   override it with the dropdown next to each column if it guessed wrong
   (e.g. a zip-code column of pure digits that should stay a string).
2. **Build audience rules** — click "Add rule". Field pickers are
   populated only from your CSV's real headers, never hardcoded. Choose an
   operator (`equals`, `contains`, `starts_with`, `>`, `<`, `is_empty`,
   `in-list`), group conditions with AND/OR, and nest a group inside a
   group up to 3 levels deep. Each rule is capped at 10 conditions and 3
   nesting levels — the UI blocks adding more and flags an over-cap rule
   in red so it's never silently truncated.
3. Optionally enable a **suppression list**: pick a field and paste a list
   of values (one per line or comma-separated). Contacts whose value is on
   that list are excluded from the rule's matches even if they'd otherwise
   match — modeling a do-not-contact / already-enrolled list.
4. Give the rule a free-text **action label** (e.g. "Enroll in Sales
   Handoff sequence"). This is documentation only — flow-audit never sends
   anything or calls any action; it just shows you who *would* be affected
   and lets you record what that action would have been.
5. Review **Audit results** per rule and the **Conflict matrix** across all
   active rules.

## Methodology notes

- **Matching**: a rule is a tree of AND/OR groups over leaf conditions.
  Leaf evaluation coerces the CSV cell to the field's declared type
  (string/number/date) before comparing; `is_empty` matches a blank/missing
  cell, every other operator treats a blank cell as non-matching (it never
  "accidentally" matches `contains ""`).
- **Sample table**: capped at 25 matched rows; the exact leaf condition(s)
  that were true for each row are highlighted in that row's cells, and
  listed as a clause summary.
- **Near-miss heuristics** (opt-in reading aid, explicitly labeled, **not
  exhaustive validation** — always review your own data):
  - `fails-exactly-one` — every leaf condition in the rule is evaluated
    independently (flattening the AND/OR tree structure), and exactly one
    of them was false. This ignores short-circuiting and group structure
    on purpose, as a simple "how close was this row" signal — it does not
    mean the row would match if you changed the tree's logic.
  - `same-value-different-case` — a string condition's target value
    matches the cell except for letter case (e.g. rule wants `Active`, row
    has `active`).
  - `edit-distance-N` (N = 1 or 2) — for `equals`/`contains`/`starts_with`
    string conditions, the row's value and the condition's target value
    are within Levenshtein edit distance 1–2 of each other (e.g.
    `gmial.com` vs `gmail.com`). This is a generic string-similarity
    heuristic, not an email-specific or domain-specific typo detector.
  Every near-miss row shows the exact heuristic name and a plain-language
  reason — never a bare "near match" claim.
- **Conflict matrix**: pairwise contact-overlap count between every pair of
  currently *active*, valid rules, computed from each rule's matched-row
  set (simple set intersection). This is a proxy for double-enrollment
  risk in the current snapshot — it says nothing about whether your real
  platform's re-entry or suppression logic would actually enroll the same
  contact twice.
- **CSV import**: empty files, files with no header row, and header-only
  files (no data rows) are rejected with a specific message. Missing/short
  rows are padded with empty cells instead of crashing. Rows beyond 10,000
  are truncated with a visible warning banner. Duplicate headers are
  auto-renamed (`name`, `name_2`, ...) with a warning.
- **Sanitization**: every CSV cell value is HTML-escaped before it is
  inserted into any table, near-miss list, or field picker, so a contact
  record containing `<script>` or other markup cannot execute or corrupt
  the page.

## Limitations (read before you trust the output)

- **No persistence.** This is a single local HTML file with no backend and
  no storage. Reloading the page clears your imported CSV and rules —
  there is no saved rule library. Re-import and rebuild each session, or
  keep your rule definitions in a separate doc/spec.
- **Not a live connection.** Nothing here reflects your platform's current
  contact state, and nothing here changes it. It is only as fresh as the
  CSV you last imported.
- **No time/event simulation.** Trigger timing, delays, waits, re-entry
  windows, and multi-step workflow logic are entirely out of scope. If two
  people read the same field-based rule differently ("does `mql` mean
  right now or ever?"), that ambiguity is in your CSV export and your
  rule, not something this tool resolves for you.
- **Near-miss and conflict results are heuristics**, not certifications.
  They are designed to catch the obvious cases (a typo, a case mismatch, an
  almost-matching AND clause) fast, so you look in the right place — they
  are not a substitute for reviewing your own filter logic and data.
- **Client-side only, single tab, single session.** There's no
  multi-user collaboration, no export/import of rule sets, and no audit
  trail beyond what's on screen right now.

## Development

Core logic (`js/csv-utils.js`, `js/rule-engine.js`) is plain,
dependency-free JavaScript that runs unmodified in Node (for tests) and in
the browser (loaded via `<script>` tags, no bundler). The UI modules
(`js/state.js`, `js/csv-panel.js`, `js/rule-builder.js`,
`js/results-panel.js`, `js/app.js`) are browser-only and wire that logic to
the DOM.

Run the test suite:

```
node --test tests/
```

46 tests cover CSV validation and sanitization, type inference/coercion,
every condition operator, AND/OR tree evaluation and complexity caps,
suppression lists, all three near-miss heuristics, and rule/conflict-matrix
execution end to end.

## Project layout

```
index.html              entry point — open this in a browser
css/styles.css          all styling (system fonts, light/dark aware)
js/csv-utils.js         CSV parsing/validation, escaping, type inference (Node + browser)
js/rule-engine.js       condition-tree evaluation, near-miss, conflict matrix (Node + browser)
js/sample-data.js       bundled sample CSV as a JS string, for zero-network "Load sample data"
js/sample-rules.js      3 preset example rules for the sample dataset
js/state.js             shared in-memory app state (browser only, no persistence)
js/csv-panel.js         import UI, field-type override table (browser only)
js/rule-builder.js      rule/condition-tree builder UI (browser only)
js/results-panel.js     results, near-misses, conflict matrix rendering (browser only)
js/app.js               bootstraps the page, owns the recompute pipeline (browser only)
data/sample-contacts.csv  the same sample CSV, as a standalone file for reference/re-import
tests/engine.test.js    node --test suite for csv-utils.js + rule-engine.js
```
