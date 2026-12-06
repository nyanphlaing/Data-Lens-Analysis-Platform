# Data Lens Analysis Platform

Double-click **Open Data Lens.bat** (or `App Files/index.html`) to open it in your browser (Chrome, Edge, Firefox). No install, no internet, no server:
your data never leaves the computer.

## What it does
1. **Validates the file** — accepts .csv / .tsv / .txt and Excel .xlsx / .xlsm (read with a built-in reader, no libraries).
   Rejects other types, old .xls, password-protected or damaged workbooks with a clear error.
   For multi-sheet workbooks the sheet with the most data is picked automatically; switch sheets from the results header.
2. **Parses** — auto-detects `,` `;` tab `|`, handles quotes, embedded newlines, BOMs, UTF-8/UTF-16/Windows-1252.
3. **Cleans & organises** — skips title lines, finds the header (or generates one), fixes blank/duplicate
   headers, pads/trims ragged rows, removes repeated headers, total rows, blank rows/columns and duplicates,
   standardises placeholders (N/A, null, -, ?), parses currency / thousands separators / % / (negatives) / 1.2k,
   converts mixed date formats to ISO (detects day-first vs month-first), merges label variants
   ("north", "NORTH " → "North"), flags ID columns, sorts chronologically.
4. **Checks viability** — at least 5 rows, at least one numeric measure, ≤ 60 % missing, ≤ 30 % misaligned rows.
   If it fails, an error screen explains every problem and how to fix it. Otherwise a 0–100 quality score and warnings are shown.
5. **Analyses** — key figures, growth & trend lines per period, best/worst periods, streaks, segment breakdowns,
   correlations, row-level outliers (robust z-score + IQR), unexpected negatives, future dates, unusual periods.
6. **Dashboard** — choose the metric to track, period, date range, breakdown and filters; KPIs, a metric tracker
   with sparklines and growth for every measure, trend chart (or table), breakdown bars, distribution, anomalies.
7. **Two reports** (switch in the Report tab; each downloads as a standalone HTML file or prints to PDF):
   - **Business report** — plain-language write-up for managers: summary, performance over time,
     where results come from, issues needing attention, conclusions and recommendations, with numbered figures.
   - **Technical report** — full detail for analysts: validation checks, cleaning log, statistics, trend tables,
     segments, correlations, every anomaly and column profiles.
   Cleaned CSV and a JSON summary can also be exported.

## Folder layout
```
Data Lens Analysis Platform/
├── Open Data Lens.bat        ← double-click to start
├── README.md
├── App Files/                ← the application (keep these together)
│   ├── index.html
│   ├── Styles/styles.css
│   └── Scripts/              parser, xlsx (Excel reader), cleaner, validator, analyzer,
│                             charts, dashboard, report (technical), narrative (business), sample, app
└── Sample Data/
    ├── Sales Data (Messy).csv
    ├── Sales Workbook (3 Sheets).xlsx
    ├── Invalid - Too Few Rows.csv
    ├── Invalid - No Numbers.csv
    └── Invalid - Mostly Empty.csv
```

Naming scheme: folders and files you open use Title Case with spaces; code files inside `Scripts/` stay lowercase.
Downloads are named after the source file, e.g. `Sales Data (Messy) - Business Report.html`,
`Sales Data (Messy) - Cleaned Data.csv`, `Sales Data (Messy) - Summary.json`.

## Licence
Released under the [MIT Licence](LICENSE).
