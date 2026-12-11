# Data Lens Analysis Platform — Documentation

Data Lens turns a raw spreadsheet export into a cleaned dataset, an interactive dashboard and two written reports, entirely inside the web browser.

**How to use this guide.** New to Data Lens? Read the Overview, the Quick start and the Worked example first: together they explain the whole app in a few minutes. The sections after that are reference, to look up how each part works. Unfamiliar terms are explained in the Glossary at the end.

## Contents

1. [Overview](#overview)
2. [Quick start](#quick-start)
3. [How it works](#how-it-works)
4. [Worked example: one messy file, start to finish](#worked-example-one-messy-file-start-to-finish)
5. [Reading and validating files](#reading-and-validating-files)
6. [Cleaning and organising](#cleaning-and-organising)
7. [Merging several files](#merging-several-files)
8. [Safeguards for mismatched data](#safeguards-for-mismatched-data)
9. [Analysis](#analysis)
10. [The results screen](#the-results-screen)
11. [Reports and downloads](#reports-and-downloads)
12. [Privacy and offline use](#privacy-and-offline-use)
13. [Under the hood](#under-the-hood)
14. [Sample and test data](#sample-and-test-data)
15. [Common questions](#common-questions)
16. [Limits and glossary](#limits-and-glossary)

---

## Overview

You give Data Lens one or more CSV or Excel files. It checks whether the data can support a report, fixes common mess, analyses it and explains what it found in plain language.

It is built for people who receive data rather than build it: managers, analysts and small teams who need to know quickly what a file says and whether it can be trusted. Nothing is installed, no account is needed and the data never leaves the computer.

| You give it | It gives you back |
| --- | --- |
| One CSV, TSV, TXT or Excel file | A verdict on whether the data is usable, with a quality score out of 100 |
| Several files to combine | One merged dataset, with a note on what was matched, skipped or removed |
| Messy data (titles, totals, mixed dates, symbols) | A cleaned table you can download, plus a log of every change |
| Amounts in several currencies or units | A prompt to convert them to one currency or unit, with your approval |
| Any viable dataset | A dashboard, a business report, a technical report and a JSON summary |

The platform works in three stages:

- **Prepare** — read, merge and clean the data.
- **Check** — validate it, and stop to ask you when something in the data is unclear, or currencies or units don't line up.
- **Explain** — analyse trends, groups, relationships and anomalies, then present them.

---

## Quick start

You can go from a file to a finished report in about a minute.

1. **Open the app.** Double-click `Open Data Lens.bat`, or open `App Files/index.html` in Chrome, Edge or Firefox. No installation or internet connection is needed.
2. **Add your data.** Drag a file onto the drop area or click to choose one. To combine files, select several at once (for example a month per file). Use **Try a messy sales sample** to see the platform with a built-in file, or **Try a non-viable sample** to see the error page.
3. **Watch the steps.** A checklist shows each stage as it runs. If dates or numbers can be read two ways, amounts are in different currencies, or files use different units, a window asks what to do before it carries on.
4. **Read the results.** The results page opens on the **Dashboard**. A banner lists any notes about the data, and badges summarise the quality score, record count, date range and anomalies.
5. **Share or keep the output.** In the **Report** tab, choose the business or technical report, then download it as HTML or print it to PDF. You can also download the cleaned data as CSV, or a JSON summary.

If the data is not usable, an error page explains what is wrong and how to fix the file. If Data Lens read a column wrongly, use **✎ Adjust columns** to correct it and run the analysis again.

---

## How it works

Every upload runs through the same nine steps, in order, and the progress checklist on screen names each one as it runs.

```mermaid
flowchart TD
    A["1. Read the files<br/><small>CSV, TSV, TXT or Excel</small>"] --> B["2. Check each file<br/><small>empty, unreadable, too large, wrong type</small>"]
    B -->|fails| X["Error page with a fix"]
    B --> C["3. Match and merge<br/><small>several files only</small>"]
    C --> D{{"4. Clean and organise<br/><small>asks you if anything is unclear</small>"}}
    D --> E{{"5. Check currencies<br/><small>asks you if mixed</small>"}}
    E --> F{{"6. Check units and scale<br/><small>asks you if mismatched</small>"}}
    F --> G["7. Validate<br/><small>quality score out of 100</small>"]
    G -->|not viable| X
    G --> H["8. Analyse<br/><small>trends, groups, links, anomalies</small>"]
    H --> I["9. Build the results<br/><small>dashboard, reports, CSV, JSON</small>"]
```

Only two things stop the run. A file that fails a check in step 2 or step 7 ends on the error page, which says what is wrong and how to fix it. Unclear data (step 4), mixed currencies (step 5) or mismatched units (step 6) pause the run until you decide, and nothing is converted without your approval.

Every automatic change is written to a cleaning log, so you can always see what was done to your data and why.

---

## Worked example: one messy file, start to finish

To see the steps in action, here is what happens to `Sales Data (Messy).csv`, the sample behind the **Try a messy sales sample** button. It is a 650-line export from a till system with the kind of mess real exports have.

| Step | What Data Lens did |
| --- | --- |
| Read | Detected commas as the separator and read 650 lines. |
| Find the table | Removed 2 title lines ("Quarterly Sales Export - Generated by POS System" and "Confidential") and 3 blank lines, then found the header row. |
| Repair the rows | Padded 1 row that was missing its last fields, and removed 1 Total row that would have double-counted the figures. |
| Tidy the values | Trimmed stray spaces in 163 cells, turned 21 placeholders such as N/A and ? into blanks, and removed 3 duplicate rows. |
| Understand the columns | Order ID became an ID column. Order Date became a date column, with mixed formats such as `Jul 3, 2024` and `13/04/2025` read day-first. Region, Product Category and Sales Rep became categories, with 4 spelling variants merged (such as `West ` and `NORTH`). Units, Unit Price, Revenue, Discount and Customer Rating became measures, with `$` and `%` stripped. |
| Check | Viable, with a quality score of 99/100 and one note about the repaired row. |
| Analyse | Picked Revenue as the main measure ($656,464 in total), grouped it by month from January 2024 to December 2025, and found a rising but noisy trend (+92.6%, R² 0.13). Because that trend line fits poorly, the reports lead with the direct comparison instead: 2025 was 57% higher than 2024. Flagged 6 anomalies, including an order dated 2031 and a negative revenue. |
| Present | Built the dashboard, both reports, a cleaned CSV of 640 records and a JSON summary. The 2031 order stays in the data but is left out of the trend lines, so the Records tile reads "639 of 640 · 1 with an outlying or missing date left out". |

Nothing in the original file was changed, and every step above is listed with its count in the cleaning log on the Validation & cleaning tab.

---

## Reading and validating files

Data Lens accepts CSV, TSV, TXT, .xlsx and .xlsm files up to 150 MB, and decides whether the data can support a report before it analyses anything.

### Reading

- **Text files** (CSV, TSV, TXT): the separator is detected automatically from comma, semicolon, tab or pipe, by picking the one that gives the most consistent column count. The text encoding is detected too (UTF-8, UTF-16, or Windows-1252 for older exports).
- **Space-separated text** (.txt with columns lined up by spaces, such as `4 nonspam 0.000 j6:N,j9:N`): spaces are used as the separator only as a fallback, when none of the usual separators gives a consistent column count **and** at least 90% of lines split into the same number of fields on spaces. Any run of spaces or tabs counts as one separator, and quoted values keep their spaces. Because of the 90% rule, prose and ordinary CSVs with spaces inside values are never split on spaces. The Validation & cleaning tab shows the format as "Text, space separated".
- **Documentation files**: a .txt that reads like a README, credits or notes (sentences and lists rather than rows of values) is recognised. Opened on its own it gets a clear "looks like documentation" message; selected together with data files it is simply skipped.
- **Excel workbooks** (.xlsx, .xlsm): read by a built-in reader, with no add-ons. When a workbook has several sheets, the one with the most data is opened first, and a sheet picker on the results page switches to another.
- **Not accepted**: old .xls, .ods and .numbers spreadsheets, password-protected workbooks, and binary files renamed to .csv. Each gets a clear message saying what to do instead, usually "open it in Excel and save as .xlsx or CSV".

### Viability: can this data support a report?

After cleaning, the data must pass these checks. Failing any one of them ends on the error page, with the reason and a suggested fix.

| Check | Fails when |
| --- | --- |
| Tabular structure | Every line holds one field, so there are no columns |
| Row alignment | More than 30% of rows have the wrong number of fields |
| Enough records | Fewer than 5 usable rows remain after cleaning |
| Numeric data | No column holds measurable numbers (amounts, counts, scores) |
| Completeness | More than 60% of all cells are empty |
| Usable measures | Numeric columns exist, but none has at least 5 values |

A file that passes can still carry warnings, for example fewer than 30 rows, no date column, or values that did not fit their column's type. Warnings appear in a banner above the results and in both reports.

### Quality score

Every viable dataset gets a quality score out of 100, shown as a badge on the results page. It starts at 100 and loses points for each problem, up to a cap per problem:

| Problem | Points lost (maximum) |
| --- | --- |
| Missing cells | up to 35 |
| Misaligned rows | up to 15 |
| Duplicate rows | up to 15 |
| Values that didn't fit their column's type | up to 15 |
| Fewer than 30 rows | 10 |
| Dates or numbers that could be read more than one way (10 per column) | up to 20 |
| Currencies mixed and not converted | 10 |
| Units or scale mismatched and not fixed | 10 |
| No date column | 5 |

The badge is green from 80, amber from 60 and red below 60.

---

## Cleaning and organising

Data Lens cleans the data automatically in a fixed order, and records every change with a count in the cleaning log (Validation & cleaning tab). Your original file is never modified.

### Finding the table

| Step | What it does | Why |
| --- | --- | --- |
| Remove title lines | Drops report titles and notes above the real header | Exports often start with "Sales report, printed 3 May" |
| Detect the header | Finds the header row; if there is none, names columns Column 1, Column 2… | Analysis needs column names |
| Fix column names | Renames blank or duplicate headers | Two columns called "Amount" can't be told apart |
| Repair row lengths | Pads short rows with blanks, trims fields beyond the header | Keeps every value under the right heading |
| Remove repeated headers | Drops header lines that reappear inside the data | Common when files were pasted together |
| Remove total rows | Drops summary rows: Subtotal and Grand total always, and Total when the row looks like a sum (a blank label, or figures that add up). A brand called Total is kept, with a warning | They would double-count every figure |
| Turn period columns into rows | When a sheet has one column per month, quarter or year (Jan 2025, Feb 2025…), makes one row per period, with a Month, Quarter or Year column and a Value column. Total and year-to-date columns are left out | Trends need one date column, not a column per month |

### Tidying the values

| Step | What it does |
| --- | --- |
| Trim spaces | Removes leading, trailing and double spaces |
| Standardise missing values | Turns N/A, null, "-", "?", `***` and similar placeholders into empty cells. Number codes such as −999 are [asked about](#unclear-dates-and-numbers) |
| Remove empty rows and columns | Drops rows and columns with no real content |
| Remove duplicate rows | Finds identical rows and [asks](#unclear-dates-and-numbers) whether to remove the copies, keep every row, or choose for each one. Two identical sales can both be real |
| Convert numbers | Reads `$1,200`, `12%`, `(300)` as −300, `1.234,56` (European) and `1,00,000` (Indian) as numbers |
| Read European numbers | Uses the file's own clues (comma decimals, `;` separators) to read `1.250` as 1,250. If there are none, Data Lens asks you before analysing |
| Align percentages | Reads 0.08 as 8% when the rest of the column is written as percentages |
| Standardise dates | Converts mixed formats (03/05/2025, 5 March 2025, 2025-03-05) to one format, YYYY-MM-DD |
| Unify category labels | Merges spelling variants such as "north", "North " and "NORTH". Codes containing digits, such as WH-1002, keep their capitals |
| Blank invalid values | Empties a value that doesn't fit its column, such as "abc" in a number column, and counts it |
| Sort by date | Orders rows chronologically when there is a date column |

### Understanding each column

Each column is given a **type** and a **role**, which decide how it is analysed:

- **Measure** — a number to add up or average, such as Revenue or Units. Prices, rates and scores are averaged rather than totalled.
- **Dimension** — a category to group by, such as Region or Product (2 to 50 distinct values).
- **Date** — drives trends and growth over time. With no date column, a Year column is used instead, together with a Month or Quarter column if there is one.
- **ID** — an order number, account number or code. It is kept in the data but never added up. A first column of plain whole numbers is also treated as an ID when it has no header (Column 1) or is named like a key (hostid, No., Number, Store number), even when values repeat, as a foreign key does. Counts such as Units or Qty, and amounts such as Paid, stay measures. Codes written with leading zeros, such as zip codes (`08383`) or account numbers (`0012`), are kept exactly as written, so the zeros are never lost. The same goes for codes that mix digits and letters (`85123A`, `C536379`).
- **Text** — free text such as notes, kept but not analysed.

When a file has no header row, its columns are named Column 1, Column 2… and a hint on the results page offers **✎ Name the columns**, which opens [Adjust columns](#adjust-columns) with those columns highlighted for renaming.

Ambiguous dates such as 01/07/2025 are settled by looking at the other dates in the column: if any day is above 12, the order is clear. Failing that, Data Lens looks at another date column, the order of the rows, and dots (01.07.2025 is day-first). If nothing settles it, Data Lens [asks you](#unclear-dates-and-numbers) before analysing. You can override it with [Adjust columns](#adjust-columns).

---

## Merging several files

When you open several files together, Data Lens combines them into one dataset, but only the files that describe the same kind of records. A **Source File** column is added so every row can be traced back to its file.

### How columns are matched

The file that shares the most columns with the others sets the starting layout, so one unrelated file can't push the real data aside. Each other file's columns are then matched in this order:

1. **Same name**, ignoring case, spaces and punctuation ("Order Date" = "order_date").
2. **Known synonyms**, such as Qty → Units, Sales or Amount → Revenue, Date → Order Date, Receipt No → Order ID.
3. **Close spelling**, which catches small typos ("Reveune" → "Revenue").
4. **Position**, only for a file with no header row whose column count matches exactly.

A column with no match becomes a new column, left blank for the other files. If the file that sets the layout has no header row itself, its generated names (Column 1, Column 2…) become the layout.

### Lookup files

Some exports come with a separate mapping file, such as `hostnames.txt` that pairs each host ID with its name. A file with exactly two columns, one of unique whole-number IDs and one of text, is treated as a **lookup table** when it is opened together with other files:

- it is not merged as rows;
- Data Lens finds the column in the other files whose values match its IDs (at least 80% of them, or 50% when the column names match);
- it adds the text as a new column (named after the lookup's heading, or after the file name, such as "hostname") to every row with a matching ID.

The Merged files card marks the file as **Lookup** and shows how many rows were matched, and both reports say which column was added. Opened on its own, a lookup file can't be analysed (it has no figures), so the error page says it looks like a lookup table and suggests opening it together with the data file.

### Which files are skipped

A file is left out, with the reason shown on the results page and in the reports, when:

- it has no data rows (an empty export);
- fewer than 2 of its columns match, or fewer than half of them (a different layout, such as a staff list among sales files);
- it has no header row and its column count doesn't match the others;
- it is a .txt that reads like documentation (a README or credits file);
- it looks like a lookup table, but none of the other files has matching IDs.

### Dates and duplicates across files

- **Dates** are standardised file by file. An ambiguous date such as 01/07/2025 is read the same way as the other files when they settle the order. If nothing does, Data Lens asks you, file by file.
- **Duplicates**: a record that appears in more than one file, for example where two monthly exports overlap by a day, is found and [you are asked](#unclear-dates-and-numbers) whether to count it once. **Remove the copies** is picked for you when the overlap is clear. It isn't when rows often repeat within a file (more than 2%, such as two identical coffees sold on the same day) and no order number tells them apart.

The **Merged files** card on the Validation & cleaning tab shows how each file's columns were matched, so the result can always be checked. To change a match, use [Adjust columns](#adjust-columns).

---

## Safeguards for mismatched data

Four safeguards stop misread values, or figures in different currencies or units, from being added together silently. Three of them pause the run and ask you; the fourth lets you correct anything by hand.

| Safeguard | Catches | What happens |
| --- | --- | --- |
| Unclear values check | Dates or numbers that can be read two ways, codes for missing values, totals among the rows | Pauses and asks you which reading is right |
| Currency check | Amounts in more than one currency | Pauses and asks you to convert to one currency or keep them |
| Units & scale check | Merged files using different units or scale | Pauses and suggests a fix for the odd file only |
| Adjust columns | Anything detected wrongly | You correct types, dates, names or file matching, then re-run |

### Unclear dates and numbers

Data Lens asks before analysing when the file doesn't settle one of these:

| Question | Example |
| --- | --- |
| What does this date or number mean? | 06/08/2025, or 1.250 |
| Are repeated rows copies? | The same sale listed twice, in one file or across files |
| Is this number a code for “missing”? | −999 or −200, repeated and far from every other value |
| Are some rows totals of other rows? | “World” listed beside countries |
| Should this figure be added up or averaged? | A column called “Value” or “Salinity”, whose name doesn't say. The likelier choice is picked for you |

Files where everything is clear ask nothing.

For **repeated rows** you can remove the copies, keep every row, or pick **Choose for each one** to see each repeated row, where it is in your file, and set how many of it to keep. The first 100 are listed, and one choice covers the rest. When an order number, ID or time shows they are copies, removing them is already picked. Rows that are mostly blank and repeat are removed without asking.

Some values can be read in two ways: 06/08/2025 is 6 August or 8 June, and 1.250 is 1,250 or 1.25. A wrong guess would make every figure wrong. Data Lens looks for clues in the file first, and only when it finds none does the run pause and ask. The window shows a real value from your file and what it would become:

- pick the reading that is right, and the data is read that way;
- or pick **I'm not sure**, and the run carries on with the most likely reading. The results and both reports then say it is *not confirmed*, and 10 points come off the quality score.

When several files are unclear, each is asked about separately, because one branch may write dates differently from another. The first answer is filled in for the rest, and you can change any that differ. Answers are listed in the cleaning log. **✎ Adjust columns** changes how a column is read or combined, and **Undo all corrections** there asks every question again.

### Currencies

Data Lens recognises 28 currencies from symbols (`$` `€` `£` `¥` `₹` and more), codes (USD, EUR, MMK and more) or the column heading, such as `Revenue (USD)` or `Sales (£)`. Look-alike dollars such as `S$`, `A$` and `HK$` are kept apart from US dollars.

When one column mixes currencies, or merged files use different ones, the run pauses. The window lets you:

- choose the currency to show everything in;
- check or type each exchange rate, or click **🌐 Get today's rates** to fetch the latest daily rates (the only optional online feature);
- choose which columns to convert, and which currency unmarked amounts are in.

Each rate is labelled *today*, *yours* or *approximate*, so you always know where it came from. If you choose **Keep amounts as they are**, a red *Mixed currencies* badge, a warning and a 10-point score penalty remain. The **💱 Currency** button on the results page can show the results in any other currency at any time.

### Units and scale

When files are merged, Data Lens checks each numeric column file by file. It flags a file when:

- its **heading names a different unit**, such as `Weight (kg)` vs `Weight (lb)`, or `Sales ($000s)` vs `Sales`. It knows weight, length, volume, and thousands, millions and billions;
- or its **values sit about 10×, 100× or 1,000× apart** from the other files with little overlap, which catches a file typed in thousands with no label.

The window suggests a fix for that file only, such as "Divide by 2.205 (lb → kg)" or "Multiply by 1,000". Files that are simply different sizes, such as a flagship store and a kiosk, are not flagged because their values overlap. Kept mismatches get a red badge, a warning and a 10-point penalty. The **📏 Units** button reopens the choice.

### Adjust columns

**✎ Adjust columns** is available on the results page and on the error page. For each column you can:

- set what it is used as: measure, date, category, text, ID, or exclude it;
- choose whether a measure is added up or averaged;
- force the date order (day-first or month-first);
- rename it.

Under **Reading the data** you can also choose the number style (1,250.50 or 1.250,50), whether identical rows are kept or removed (or **Ask me again**), and whether rows labelled Total are kept or removed. If a sheet with one column per month should stay that way, choose **Leave as columns**.

For merged data you can also choose where each file's columns go, keep a column separate, ignore one, or pull a skipped file back in. Corrections are kept while you re-analyse the same files, listed in the cleaning log, and can be undone with one click.

---

## Analysis

The analysis answers four questions about the data: how it changed over time, where the results come from, which measures move together, and which values look wrong. The main measure (usually the first money or quantity column) leads every summary.

### Trends and growth

When there is a date column, values are grouped into periods. The period length is picked from how long the data runs, and you can change it on the dashboard:

| Data covers | Grouped by |
| --- | --- |
| Up to 45 days | Day |
| Up to about 6 months | Week |
| Up to 4 years | Month |
| Up to 12 years | Quarter |
| Longer | Year |

For each measure Data Lens reports:

- **Growth** (the headline figure on the dashboard and in the reports) — the latest 12 complete months against the 12 before (for example 2025 vs 2024). With less than two years of data, the second half of the period against the first.
- **Trend change** — the overall rise or fall along a straight best-fit line, as a percentage. Above +5% reads as up, below −5% as down, otherwise flat.
- **R²** — how closely the periods follow that line, from 0 to 1. Below 0.3 the trend is called noisy, so it should be read as a general direction only.
- **Second half vs first half**, **average change per period**, and the **best and worst periods**.

**Part-finished periods are left out.** If your data stops on 5 January, those five days aren't compared with whole months: January is drawn as a hollow dot on the chart and counted in the totals, but left out of growth and trends. The dashboard and both reports say so.

Most measures are added up. Prices, unit costs, rates, ages, headcount, stock levels, balances and readings (such as blood pressure, exam marks, speed or humidity) are averaged instead, because adding them makes no sense, and years are never added up. If one is combined the wrong way, choose **always add up** or **always average** in [Adjust columns](#adjust-columns).

**Groups that come and go are pointed out.** If a file has one row per group per date, such as each city every month, and cities join partway, the total or average can move without any real growth. The results say so, and give the change for the groups present throughout.

Future dates, and stray dates far from the rest, are left out of trend lines so one typing error can't stretch the timeline.

### Segments: where the results come from

Category columns with 2 to 15 groups (such as Region or Product) are used to break the main measure down. For each group you see its total or average, its share of the whole and its record count. A group holding more than half of the total is flagged as a concentration risk.

### Relationships between measures

Every pair of measures is compared with a correlation (r), from −1 to +1. Pairs with r of 0.5 or more (either direction) are listed: 0.5 to 0.65 is moderate, 0.65 to 0.8 strong, above 0.8 very strong. A correlation shows that two measures move together. It does not prove that one causes the other, and the reports say so.

### Anomalies

Anomalies are values worth checking before the figures are trusted. Each one is explained in plain language on the dashboard.

| Kind | Flagged when |
| --- | --- |
| Unusually high or low value | It is far from the typical value by a robust measure (3.5 robust standard deviations) **and** outside the normal range of the middle half of the data |
| Unexpected negative | A negative number in a column that is otherwise always positive |
| Future date | A date later than today |
| Unusual period | A day, week or month that breaks sharply from the trend line |

Two guards keep the list useful: values that recur often (such as a standard price) are not flagged, and a modest low value is not flagged when the column spans a very wide range.

---

## The results screen

The results page has a header with badges and action buttons, a notes banner, and four tabs: **Dashboard**, **Report**, **Cleaned data**, and **Validation & cleaning**.

### Header and badges

Badges summarise the run at a glance: files merged, viability, quality score, record and column counts, date range, anomalies, the currency in use, columns rescaled and corrections you made. A red badge always means something needs your attention. The buttons beside them are **💱 Currency**, **📏 Units** (shown only when a unit check found something), **✎ Adjust columns** and **+ Add files** (merge more files into the current data).

### Dashboard

The controls along the top apply to everything below them: the metric to track, the period (day to year), a date range, the category to break down by, and an optional filter.

| Part | What it shows |
| --- | --- |
| KPI tiles | Total or average of the metric, growth, the latest and best period, record count. The Records tile says "all rows", or how many records a filter you set leaves out, or how many have an outlying or missing date and sit outside the default date range. The Anomalies tile jumps to the anomaly list. |
| Metric tracker | A card for every measure (up to 11, plus record count) with its total, growth and a sparkline. Click one to track it. |
| Trend chart | The metric by period, a dashed trend line, and rings on unusual periods. **Show as table** lists the same numbers. |
| Heatmap | The metric by group and period. Darker or brighter cells mean higher values, "–" means no records. Shows the latest 24 periods and top 10 groups, and has its own table view. |
| Breakdown | Horizontal bars per group with value and share. More than 10 groups fold into "Other". |
| Distribution | A histogram of the metric's values, clipped to the 1st–99th percentile so one extreme value doesn't flatten it. |
| Anomalies | Every flagged value with a plain explanation, filters by kind and column, the full record on expand, and a link to that row in the data. |

Every chart shows exact values on hover.

### Cleaned data

The full cleaned table, 100 rows per page, with a search box, each column's type, the original line number of every row, and anomalies highlighted in red. Move between pages with **« First**, **← Prev**, **Next →** and **Last »**, or type a page number in the **Page** box and press Enter.

### Validation & cleaning

The viability checks with pass, warning or fail, a before-and-after summary, the cleaning log, the Merged files card for merged data, and a profile of every column (type, missing values, distinct values, range).

### Colours and accessibility

Colours carry meaning, so they are used consistently:

- **Each measure keeps one colour** everywhere: its tracker card, trend line, bars and report charts. Seven muted, colour-blind-safe hues based on the Okabe-Ito palette are given out in a fixed order. An eighth measure and the record count are gray, never a reused colour.
- **The heatmap uses the Cividis scale** in nine steps, chosen because it reads correctly with colour-blindness and in grayscale.
- **Green, amber and red are reserved** for good, warning and problem states, and always come with an icon or words.
- Light and dark themes are both supported (the ◐ button). Downloads and prints always use the light colours.
- Charts offer table views, so the numbers can be read with a keyboard or a screen reader.

---

## Reports and downloads

The same analysis is written up two ways: a **business report** for decision-makers and a **technical report** for people who check the numbers. Switch between them in the Report tab.

| | Business report | Technical report |
| --- | --- | --- |
| Reader | Managers, stakeholders | Analysts, auditors |
| Style | Plain-language prose with numbered figures | Sections, tables and exact statistics |
| Sections | Summary · Performance over time · Where the results come from · Links between measures · Issues needing attention · Conclusions and recommendations · About the data | Executive summary · Data validation · Cleaning & organisation · Key figures · Trends & growth · Segment analysis · Relationships · Anomalies · Column profiles · Limitations & caveats |
| Charts | Trend, a coarser roll-up (such as quarters), breakdown bars, heatmap | A trend chart per main measure, breakdown bars, heatmap |
| Extra | Recommendations drawn from the data | Every check, cleaning step and statistic |

Both reports state which files were merged or skipped, any currency conversion with its rates and source, any unit rescaling, and the corrections you made, so a reader can see exactly how the numbers were produced.

When values in the main measure are flagged for checking, both reports show the main results **with and without** those records. Recommendations use the figures that don't depend on them, and only call a rise good or bad when the measure's name makes that clear (revenue up is good, cost up is not).

### Downloads

| Download | Format | Use it for |
| --- | --- | --- |
| Report | Standalone HTML file | Emailing or archiving; opens in any browser, no Data Lens needed |
| Print / Save as PDF | PDF via the browser | Printing or attaching as a PDF |
| Cleaned CSV | CSV (UTF-8) | Opening the cleaned data in Excel or another tool |
| JSON summary | JSON | Feeding another system: validation, cleaning log, columns, trends, segments, correlations, anomalies and insights |

Files are named after the source, for example `Sales Data (Messy) - Business Report.html`. Merged uploads use `Merged data (3 files) - …`.

---

## Privacy and offline use

Your data never leaves the computer. Data Lens is a set of files that runs in the browser; there is no server, no account, no tracking and no upload.

- **Processing** happens entirely in the browser tab. Closing the tab discards the data.
- **Stored in the browser** (local storage, on this computer only): the theme, the preferred report type, and exchange rates you typed or fetched.
- **The one optional online feature** is *Get today's rates* in the currency window. It runs only when you click it, or when you tick the box to do it automatically. It sends only currency codes to ExchangeRate-API (open.er-api.com) and never any of your data. Rates are cached for 6 hours, and the request gives up after 8 seconds.
- **Without internet** everything works. Exchange rates fall back to the ones you typed last time or rough built-in figures, clearly labelled.

The business report's *About the data* section confirms this for each report, and notes when currency codes were sent to look up rates.

---

## Under the hood

Data Lens is plain HTML, CSS and JavaScript with no libraries, frameworks or build step. That is why it opens straight from a folder, even offline.

```
Data Lens Analysis Platform/
├── Open Data Lens.bat        double-click to open the app
├── README.md                 short project overview
├── LICENSE                   MIT licence
├── CLAUDE.md                 project notes for AI-assisted development
├── docs/                     this documentation (Markdown, Word and PDF) and the pipeline diagram
├── tests/                    sample-data regression check (developers only)
├── App Files/
│   ├── index.html            the single page of the app
│   ├── Styles/styles.css     layout, themes and the colour palette
│   └── Scripts/              one file per job (table below)
└── Sample Data/              sample files and test sets
```

Each script does one job and adds its part to a shared `DL` object:

| Script | Job |
| --- | --- |
| parser.js | Splits text into rows and columns (including space-separated text), spots documentation files; reads numbers, dates, percentages and currencies |
| xlsx.js | Reads Excel workbooks using the browser's built-in unzip |
| cleaner.js | Finds the table, cleans values, decides each column's type and role |
| merge.js | Matches columns across files, merges them, removes cross-file duplicates, joins lookup files by ID |
| validator.js | File checks, viability checks and the quality score |
| currency.js | Detects currencies, the conversion window, exchange rates |
| scale.js | Detects unit and scale mismatches between files, the fix window |
| adjust.js | The Adjust columns window |
| checks.js | Spots missing-value codes, totals among the rows, and measures that could be added up or averaged |
| confirm.js | The window that asks the questions |
| analyzer.js | Statistics, trends, segments, correlations, anomalies and insights |
| charts.js | All charts, drawn as SVG: line, bars, histogram, columns, heatmap |
| dashboard.js | The interactive dashboard |
| narrative.js | The business report |
| report.js | The technical report and the HTML export |
| sample.js | The built-in sample files |
| app.js | Runs the pipeline, the screens, buttons and downloads |

The diagram below shows the same pipeline as the [How it works](#how-it-works) chart, with the script behind each step:

![Data Lens pipeline, with the script behind each step](Data%20Lens%20Pipeline.svg)

For developers, `node tests/regression.js` runs every sample file and merge set through the parse, clean and validate steps and compares the results with a saved baseline, so a change to the detection rules can't silently alter how existing files are read.

The app needs a recent Chrome, Edge, Firefox or Safari. Reading Excel files relies on the browser's built-in unzip support, and a few colour effects need versions from 2023 onwards.

---

## Sample and test data

The `Sample Data` folder holds ready-made files for trying each feature. For a test folder, open all the files inside it together. The two test folders each include a read-me saying what should happen.

| File or folder | Shows |
| --- | --- |
| Sales Data (Messy).csv | Cleaning: title lines, mixed dates, currency symbols, duplicates, totals |
| Monthly Sales (Month Columns).csv | A sheet with one column per month, turned into rows |
| Sales Workbook (3 Sheets).xlsx | Excel reading and the sheet picker |
| Merge 1 to Merge 4 | Merging three sales periods; the staff list is skipped as a different layout |
| Merge Test Sets / Set 1 – Coffee Shop Branches | Title lines, semicolon separators, European decimals, overlapping files, a heading typo |
| Merge Test Sets / Set 2 – Online Store Monthly KPIs | Excel, TSV and a CSV with no header row; ambiguous dates |
| Merge Test Sets / Set 3 – Warehouse Stock | Subtotals, a repeated header, ragged rows, an unrelated file and an empty export |
| Currency Tests (6 cases) | Mixed symbols, codes, look-alike dollars, currency only in headings, and an all-pounds file that should not prompt |
| Unit & Scale Tests (4 cases) | kg vs lb, a file in thousands, an unlabelled scale jump, and different-sized stores that should not prompt |
| Invalid – Too Few Rows, No Numbers, Mostly Empty | The error page for data that can't support a report |

The start page also has two built-in samples: a messy sales file and a non-viable file.

---

## Common questions

Quick answers to the questions people ask most when they first use Data Lens.

**Why was my file rejected?**

The error page names every problem it found and how to fix it. The most common reasons are fewer than 5 usable rows, no column of numbers, most cells empty, or a README or notes file opened instead of the data. If the data was read but a column was misunderstood, **✎ Adjust columns** on the error page lets you correct it and try again.

**Why is a column of numbers treated as an ID (or an ID as a number)?**

Data Lens never adds up IDs. It treats a number column as an ID when its name looks like one (Order ID, customerId, SKU, Ref), when its values count up one by one, or when it is the first column, holds whole numbers and has no header or a key-like name (hostid, No., Store number). Amount and count names such as Paid or Units stay measures. If it guessed wrong, change **Use as** for that column in Adjust columns.

**What if my file has no header row?**

The columns are named Column 1, Column 2 and so on, and a hint on the results page offers **✎ Name the columns**. The names you type are used everywhere: dashboard, reports and downloads.

**What happens if I select a README or notes file with my data?**

Nothing goes wrong. A .txt that reads like documentation is skipped automatically and listed as skipped, with the reason.

**What if I have a separate file that maps IDs to names?**

Open it together with the data file. A two-column file of IDs and names is used as a lookup table: the names are added as a new column to every matching row. On its own it can't be analysed, and the error page says so.

**Why do the totals look far too big or too small?**

Check for a red *Mixed currencies* or *Units / scale mismatch* badge. It means amounts in different currencies or units were kept as they are. Use the **💱 Currency** or **📏 Units** button to convert them.

**Why does the Records tile say some rows were left out?**

Records with no date, or with a date far outside the main range (often a typing error such as a year of 2031), are kept in the data but left out of the dashboard's date range so they can't distort the trends. They appear in the Anomalies list, and widening the date range includes them. When you set a filter yourself, the tile says "(filtered)" instead.

**Does my data go online?**

No. Everything runs in the browser on your computer. The only online feature is the optional **Get today's rates** button, which sends currency codes only.

**Can I undo a correction?**

Yes. Adjust columns has an **Undo all corrections** button, and every correction is listed in the cleaning log.

**How do I share the results?**

In the Report tab, choose the business or technical report and click **Download this report** for a standalone HTML file, or **Print / Save as PDF**. The cleaned data can be downloaded as CSV and the full results as JSON.

---

## Limits and glossary

### Known limits

- **File size** — up to 150 MB per file. Files of up to 500,000 rows have been tested: 150,000 rows took about 4 seconds and 500,000 about 15. Larger ones may be slow, because everything runs in the browser.
- **Months without a year** — columns headed only January, February… are turned into rows, but with no year (in the heading or in a Year column) they can't be placed on a timeline, so there are no trends.
- **Formats** — no .xls, .ods, .numbers or password-protected workbooks. Save them as .xlsx or CSV first.
- **Percentages around zero** — growth in figures that go above and below zero, such as temperature changes, can look huge or meaningless.
- **Months differ in length** — with less than a year of data, a month with fewer days (February) or fewer working days can show as a small rise or fall.
- **Units within one file** — the units and scale check compares merged files. A single file that changes units partway through is not checked.
- **Same name, different meaning** — if two files both say "Revenue" but one is before tax and the other after, nothing in the data shows it.
- **Headerless whole-number first column** — in a file with no header row, a first column of whole numbers is read as an ID. If it is really a count, set it back to a measure with Adjust columns.
- **Codes vs names** — "N" in one file and "North" in another are treated as different groups. Only spelling variants are merged.
- **Correlation is not cause** — linked measures are reported as associations only.

### Glossary

| Term | Meaning |
| --- | --- |
| Viable | The data passes every check needed to support a report |
| Quality score | A 0–100 rating of how complete and consistent the data is |
| Measure | A number column that is added up or averaged |
| Dimension | A category column used to group the data |
| Segment | One group within a dimension, such as the North region |
| Period | A day, week, month, quarter or year used to group dates |
| Trend change | The rise or fall along the best-fit line over the whole period |
| R² | How closely the periods follow the trend line, from 0 (not at all) to 1 (exactly) |
| Correlation (r) | How strongly two measures move together, from −1 to +1 |
| Anomaly | A value or period far enough from the usual pattern to be worth checking |
| Cleaning log | The list of every automatic change made to the data, with counts |
| Lookup table | A two-column file (an ID and a name) whose names are added to the matching rows of the other files |
| Source File | The column added to merged data that names each row's original file |
| Okabe-Ito | A set of colours designed to stay distinguishable with colour-blindness |
| Cividis | A colour scale from dark blue to yellow that reads correctly with colour-blindness and in grayscale |
