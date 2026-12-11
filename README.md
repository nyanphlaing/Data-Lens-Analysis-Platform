# Data Lens Analysis Platform

Double-click **Open Data Lens.bat** (or `App Files/index.html`) to open it in your browser (Chrome, Edge, Firefox). No install, no internet, no server:
your data never leaves the computer. (The only optional online feature is fetching today's exchange rates, which sends just a currency code.)

📘 **Full guide:** [docs/Data Lens Documentation.md](docs/Data%20Lens%20Documentation.md) explains every step, check and output in plain language.

## Pipeline

![Data Lens pipeline: read, check, parse or merge, clean, currency and units checks, validate, analyse, then dashboard, reports and downloads](docs/Data%20Lens%20Pipeline.svg)

## What it does
1. **Validates the file** — accepts .csv / .tsv / .txt and Excel .xlsx / .xlsm (read with a built-in reader, no libraries).
   Rejects other types, old .xls, password-protected or damaged workbooks with a clear error.
   For multi-sheet workbooks the sheet with the most data is picked automatically; switch sheets from the results header.
2. **Merges several files (optional)** — select or drop more than one file (or use **+ Add files** on the results
   page) and they are combined into one dataset. Each file's table is found separately, columns are lined up by
   name, common synonyms (Qty → Units, Sales → Revenue, Date → Order Date…) or close spelling, dates are standardised
   per file, columns missing from some files are left blank, records repeated across files are counted once, and files
   with an unrelated layout are skipped with a reason. A README or notes .txt selected with the data is skipped as
   documentation. A two-column **lookup file** (an ID and a name, e.g. `hostid → hostname`) is not merged as rows:
   its names are added as a new column to every row whose ID matches. A **Source File** column records where every row came from, and
   anomalies point to the file and line. The Validation & cleaning tab shows the file-by-file matching and the unified schema.
3. **Parses** — auto-detects `,` `;` tab `|`, handles quotes, embedded newlines, BOMs, UTF-8/UTF-16/Windows-1252.
   Space-separated .txt files (columns lined up with spaces, e.g. `4 nonspam 0.000 j6:N,j9:N`) are read too: spaces are
   only used as the separator when none of the usual ones fits and at least 90% of lines split into the same number of
   fields, so prose and normal CSVs are never split on spaces.
4. **Cleans & organises** — skips title lines, finds the header (or generates one), fixes blank/duplicate
   headers, pads/trims ragged rows, removes repeated headers, total rows, blank rows/columns and proven duplicates
   (repeats with no ID to prove they are copies are kept, with a warning),
   turns sheets with **one column per month, quarter or year** into rows so trends work,
   standardises placeholders (N/A, null, -, ?), parses currency / thousands separators / % / (negatives) / 1.2k,
   converts mixed date formats to ISO (detects day-first vs month-first, and **asks before analysing** when dates like
   06/08/2025 or numbers like 1.250 could be read two ways, when −999 may mean "missing", or when rows
   may be totals of other rows), merges label variants
   ("north", "NORTH " → "North"), flags ID columns (including a leading column of whole numbers named like a key or with
   no header, such as a host ID; codes with leading zeros like zip `08383` are kept as written), sorts chronologically. When a file has no header row a hint on the results page
   offers **✎ Name the columns**.
5. **Checks viability** — at least 5 rows, at least one numeric measure, ≤ 60 % missing, ≤ 30 % misaligned rows.
   If it fails, an error screen explains every problem and how to fix it. Otherwise a 0–100 quality score and warnings are shown.
6. **Analyses** — key figures, growth & trend lines per period, best/worst periods, streaks, segment breakdowns,
   correlations, row-level outliers (robust z-score + IQR), unexpected negatives, future dates, unusual periods.
7. **Dashboard** — choose the metric to track, period, date range, breakdown and filters; KPIs, a metric tracker
   with sparklines and growth for every measure, trend chart (or table), a heatmap of the metric by group and
   period, breakdown bars, distribution, anomalies. Each measure keeps its own colour across every chart
   (colour-blind-safe hues based on Okabe-Ito); the heatmap uses the Cividis scale. Light and dark themes.
   Both reports use the same colours and include the heatmap; downloads and prints always use the light palette.
8. **Two reports** (switch in the Report tab; each downloads as a standalone HTML file or prints to PDF):
   - **Business report** — plain-language write-up for managers: summary, performance over time,
     where results come from, issues needing attention, conclusions and recommendations, with numbered figures.
   - **Technical report** — full detail for analysts: validation checks, cleaning log, statistics, trend tables,
     segments, correlations, every anomaly and column profiles.
   Cleaned CSV and a JSON summary can also be exported.
9. **Manual corrections** — if something was detected wrongly, **✎ Adjust columns** (results page, and the error
   screen when data was read but failed validation) lets you set what each column is (measure, date, category,
   text, ID), exclude it, fix the date order (day-first / month-first) or rename it. For merged files you can also
   choose which column each file's column goes into, keep one separate, ignore it, or pull in a file that was skipped.
   Everything is re-analysed from the original files; corrections are listed in the cleaning log and can be undone in one click.
10. **Currencies** — the currency of every amount is recognised from symbols ($ € £ ¥ ₹ …), codes (USD, EUR, MMK …)
   or the column heading ("Revenue (USD)", "Sales (£)"). If amounts in different currencies would be added together,
   analysis pauses and asks: convert everything to one currency (at exchange rates you confirm), or keep the amounts
   as they are (a warning stays on the results). The **💱 Currency** button shows the results in any other currency.
   Exchange rates: click **🌐 Get today's rates** to fill in the latest daily rates from ExchangeRate-API (free, no account).
   This is the only time Data Lens goes online, and only when you ask — just the currency code is sent, never your data.
   You can tick "Get today's rates automatically" to do it each time the window opens. Offline, the boxes use your own
   rates from last time or rough built-in figures (each rate is labelled *today*, *yours* or *approximate*), and you can
   always type a rate in. Conversions, the rates and where they came from are listed in the cleaning log and both reports.
11. **Units & scale (merged files)** — spots a file that records a column in a different unit or scale from the other
   files: units named in headings ("Weight (kg)" vs "Weight (lb)", "Sales ($000s)" vs "Sales") or values that sit
   about 10×, 100× or 1,000× apart with little overlap (e.g. one quarter typed in thousands). Analysis pauses and
   suggests a fix for that file only (e.g. "Multiply by 1,000"); you can accept it, pick another, or keep the values as
   they are (a warning stays on the results). The **📏 Units** button reopens the choice. Amounts that still mix
   currencies are left to the currency check, and files that simply differ in size (a big store and a small kiosk) are
   not flagged.

## Folder layout
```
Data Lens Analysis Platform/
├── Open Data Lens.bat        ← double-click to start
├── README.md
├── CLAUDE.md                 ← notes for AI-assisted development
├── docs/                     ← full documentation (Markdown, Word, PDF) and the pipeline diagram
├── tests/regression.js       ← sample-data regression check (Node, developer only)
├── App Files/                ← the application (keep these together)
│   ├── index.html
│   ├── Styles/styles.css
│   └── Scripts/              parser, xlsx (Excel reader), cleaner, merge, validator, analyzer, adjust, checks, confirm, currency, scale,
│                             charts, dashboard, report (technical), narrative (business), sample, app
└── Sample Data/
    ├── Sales Data (Messy).csv
    ├── Monthly Sales (Month Columns).csv       one column per month
    ├── Sales Workbook (3 Sheets).xlsx
    ├── Merge 1 - Sales Jan-Jun 2025.csv      ┐
    ├── Merge 2 - Sales Jul-Sep 2025.csv      │ select together to try merging
    ├── Merge 3 - Sales Oct-Dec 2025.xlsx     │ (file 4 has a different layout
    ├── Merge 4 - Staff List (Different Layout).csv ┘  and is skipped)
    ├── Merge Test Sets/                        three more realistic merge tests (open all files in a set together):
    │   ├── Set 1 - Coffee Shop Branches/        4 branches · title lines, ; separator, European decimals, overlap, typo
    │   ├── Set 2 - Online Store Monthly KPIs/   .xlsx + .tsv + a CSV with no header row, ambiguous dates
    │   └── Set 3 - Warehouse Stock (Edge Cases)/ subtotals, repeated header, ragged rows, unrelated & empty files
    ├── Currency Tests/                         ← CURRENCY TESTING (see "READ ME - Currency Testing.txt" inside)
    │   ├── 1 - One Column, Mixed Symbols.csv
    │   ├── 2 - Three Stores in Different Currencies (Open Together)/
    │   ├── 3 - Currency Codes (USD, EUR, MMK).csv
    │   ├── 4 - Asia-Pacific Orders (Yen, Rupee, S$, A$, HK$).xlsx
    │   ├── 5 - All in Pounds (No Prompt Expected).csv
    │   └── 6 - Currency Only in Headings (Open Together)/
    ├── Unit & Scale Tests/                     ← UNIT & SCALE TESTING (see "READ ME - Unit & Scale Testing.txt" inside)
    │   ├── 1 - Weights in kg and lb (Open Together)/
    │   ├── 2 - Sales in Thousands (Open Together)/
    │   ├── 3 - One File Typed in Thousands, No Label (Open Together)/
    │   └── 4 - Big and Small Stores, Same Units (No Prompt Expected)/
    ├── Invalid - Too Few Rows.csv
    ├── Invalid - No Numbers.csv
    └── Invalid - Mostly Empty.csv
```

Naming scheme: folders and files you open use Title Case with spaces; code files inside `Scripts/` stay lowercase.
Downloads are named after the source file, e.g. `Sales Data (Messy) - Business Report.html`,
`Sales Data (Messy) - Cleaned Data.csv`, `Sales Data (Messy) - Summary.json`; merged uploads use `Merged data (3 files) - …`.

## Licence
Released under the [MIT Licence](LICENSE).
