# Data Lens Analysis Platform — project notes

Data Lens is an **offline, dependency-free** web app that turns raw CSV / TSV / TXT / Excel exports into a cleaned
dataset, an interactive dashboard and two written reports (business and technical), entirely in the browser.
Open `App Files/index.html` (or `Open Data Lens.bat`); it works from `file://`, with no server, build step or install.

Full user-facing guide: `docs/Data Lens Documentation.md`. Short overview: `README.md`.

## Hard rules

- **No dependencies, no build, no network.** Plain HTML/CSS/vanilla JS. Never add libraries, CDNs, bundlers or npm packages
  to the app. The only network call is the optional "Get today's rates" button in `currency.js`.
- **Data never leaves the computer.** Don't add telemetry, uploads or remote calls.
- Every script is an IIFE that adds to the global `window.DL` namespace, e.g. `DL.parser`, `DL.cleaner`, `DL.merger`.
- Changes to detection rules (delimiters, header, types, roles, merging) must keep existing sample files behaving
  **identically**. Run the regression check below before and after.
- Commits and PRs for this user carry **no** Claude co-author or "Generated with Claude Code" lines.

## Layout

```
App Files/
  index.html              single page; loads the scripts in this order:
  Styles/styles.css       layout, light/dark themes, palette tokens (--cat-1..7, --seq-0..8)
  Scripts/
    parser.js     delimiter detection (, ; tab | and a whitespace fallback), RFC-4180 parser, documentation (.txt) detection,
                  value parsing (numbers, dates, currencies) → DL.parser, DL.values
    xlsx.js       Excel reader using the browser's DecompressionStream + DOMParser → DL.xlsx
    cleaner.js    find the table (title lines, header, ragged rows), clean values, infer type & role per column → DL.cleaner
    merge.js      multi-file merge: column matching, headerless files, lookup (ID → name) joins, cross-file de-dupe → DL.merger
    validator.js  file checks + viability checks + quality score → DL.validator
    analyzer.js   stats, trends, segments, correlations, anomalies → DL.analyzer
    charts.js     SVG charts; charts.metricColor gives each measure a fixed colour
    dashboard.js  interactive dashboard
    report.js     technical report + HTML export; narrative.js = business report
    adjust.js     "✎ Adjust columns" dialog (manual corrections: use as / date order / rename / file mapping)
    checks.js     what only the user can settle after cleaning: missing-value codes, totals among rows, add up or average → DL.checks
    confirm.js    the question window, for checks.js and for dates or numbers that read two ways → DL.confirm
    currency.js   currency detection + conversion dialog; scale.js = units & scale mismatch check
    sample.js     built-in samples; app.js = controller (pipeline, screens, downloads)
Sample Data/      synthetic test files (committed); each test folder's files are meant to be opened together
tests/            regression.js + baseline.json (developer tool, Node only — not part of the app)
docs/             documentation (Markdown, Word export)
```

## Pipeline

Single file (`app.js` → `run`): read text (UTF-8/16, Windows-1252 fallback) or Excel → `validator.validateFile` →
`parser.looksLikeDocumentation` (rejects README-like .txt) → `parser.detectDelimiter` + `parser.parseCSV` →
`cleaner.clean` → unclear dates/numbers question (re-cleans with the answers) → currency step → `validator.validateDataset` (stops on errors) → `analyzer.analyze` → results.

Several files (`app.js` → `runMany`): read each file (documentation .txt files are skipped) → `merger.merge`
(anchor file sets the schema; lookups are held back and joined by ID afterwards) → `cleaner.clean` → currency step →
units & scale step → `validator.validateDataset` → `analyzer.analyze` → results.

Things worth knowing:
- `detectDelimiter` returns `' '` for space-separated text. It only tries whitespace when the best standard delimiter puts
  < 90% of sample lines at one field count, and accepts it only when ≥ 90% of lines split into the same number (≥ 2) of fields.
- `parseCSV(text, ' ')` treats a run of spaces/tabs as one separator, ignores leading/trailing whitespace, keeps quoted fields.
- A file with no header row gets columns named `Column 1…N`; the results page shows a "Name the columns" hint.
- ID detection (`cleaner.js`): `ID_NAME_RE` names, sequential unique integers, and a first column of plain integers whose
  name is generated (`Column N`) or key-like (`KEY_NAME_RE`: hostid, No., Number, Store number) — even with repeats.
- Lookup files (`merge.js` → `lookupShape`): exactly two filled columns, unique whole-number IDs + text. Joined onto the
  merged column whose values match ≥ 80% of IDs (≥ 50% if names match). Report entry gets `lookup: {key, column, matched, total}`.
- One column per period (`cleaner.js` → `periodColumns`/`unpivot`): headings such as Jan 2025, Q1 2025 or 2024 over numbers become
  rows (period + Value); total columns are left out. Merges use `cleaner.extractLong`. `corrections.data.wide = 'keep'` turns it off.
- `checkStep` in `app.js` runs after cleaning: `DL.checks.find` → window → `DL.checks.apply` changes the dataset in place. Answers are in
  `corrections.answers['*checks']`, keyed `codes:<value>`, `parts:<column>`, `combine:<column>`. New sales-type words belong in `FLOW_RE`.
- Repeated rows: `cleaner.js` step 10 finds them (before columns are excluded) and returns `ds.copies`; `checkStep` asks and re-cleans. The answer is
  `answers['*checks'].repeats` = `'remove'|'keep'|'skip'|{rowKey: how many to keep}`; `data.repeats` (Adjust columns) overrides it. In the app,
  merges pass `keepAcross`, so cross-file repeats stay in (`m.across`) until the user decides; without it the merger drops them as before.
- With no date column, a Year column (plus Month/Quarter) becomes the date; `col.unit` = `'year'|'month'|'quarter'` sets how it is shown.
- Partly covered first/last periods (`analyzer.js` → `partialPeriods`) carry `partial: true` on series points of added-up measures;
  `growth`, `halves`, `headlineGrowth` and `seriesAnomalies` skip them. Anything new that compares periods must too.
- `aggKind` decides add up vs average from the column name; `col.agg` (Adjust columns: `use` = `sum` / `mean`) overrides it.
- Never spread a whole column into `Math.min/max(...)`: it overflows the stack on large files.
- Unclear values: `cleaner`/`merger` return `questions`; `confirmStep` in `app.js` asks, and keeps answers per file in
  `corrections.answers` (`'skip'` = not sure, shown as "Not confirmed"). Merges ask before cleaning and then re-merge.
- Manual corrections live in `corrections` in `app.js` and are passed to the cleaner/merger as `overrides` / `mapping`.

## Regression check (run before and after any parsing/cleaning/merging change)

```
node tests/regression.js            # compare with tests/baseline.json; exits 1 and prints a diff on any change
node tests/regression.js --update   # accept the current results as the new baseline (only for intended changes)
node tests/regression.js <path>...  # also run extra files or a folder (merged as a group), e.g. external test data
```

It loads `parser.js`, `xlsx.js`, `cleaner.js`, `merge.js` and `validator.js` into Node (Node 18+, with a tiny DOMParser shim
for Excel) and records, for every file in `Sample Data` and every "open together" folder: delimiter, row counts, header
detection, viability, score, error codes and each column's type/role. Currency and units prompts are not exercised.

To check the UI, serve the project folder (`.claude/launch.json` has a `python -m http.server 8766` config) and open
`http://localhost:8766/App%20Files/index.html`.
