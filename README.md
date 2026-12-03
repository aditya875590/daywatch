# Daywatch

A ten-minute morning triage dashboard. **Morning overview** puts the finding, comparison evidence and inspect action first. Navy text and white surfaces keep the page quiet; lavender marks controls and amber marks **Needs attention**. The reporting date is the latest date in the active file, not today's date.

## Start

With Node.js 20+:

```sh
npm start
```

Open <http://127.0.0.1:3000>. No install, keys or external services needed for the app. Set `PORT` if 3000 is occupied.

## 60-second reviewer walkthrough

**`npm start` → Inspect search → Upload JSON → Inspect booking-api**

1. **0–15s:** Run `npm start`, open the page, check **Data through Oct 30, 2026**. Search is the priority: **0.84% → 2.70%, +1.85 percentage points**.
2. **15–30s:** Choose **Inspect search**. The filter reads search; the chart reads **Error rate (%)**. Its October 30 point is **9,911 / 276,439 = 3.59%**. Tab into chart points and use End to check it by keyboard.
3. **30–45s:** **Upload JSON → choose `e2e/fixtures/daywatch-verification.json` → Analyze file**. This bundled synthetic fixture switches the priority to **booking-api**, with **Data through Nov 14, 2026**.
4. **45–60s:** Check **0.50% → 3.00%, +2.50 percentage points**, then **Inspect booking-api**. The service, chart and table must agree. **Use sample** restores the original overview.

| Check independently | Previous week | Latest week | Estimated impact at latest traffic volume |
| --- | --- | --- | --- |
| Search | Oct 17–23: **13,495 / 1,605,568 = 0.84%** | Oct 24–30: **42,156 / 1,564,182 = 2.70%** | **≈13,147 expected; ≈29,009 excess failures** |
| Booking-api fixture | Nov 1–7: **70 / 14,000 = 0.50%** | Nov 8–14: **420 / 14,000 = 3.00%** | **70 expected; 350 excess failures** |

For the judgment call, open **Data notes → A judgment call: exclude, don’t guess**. Filters affect the finding, metrics, chart and table; notes describe the whole file. Invalid uploads preserve the working view, refresh restores the active upload in the same tab, and **Clear filters** restores the file's full scope.

## How triage works

- Within the selected service/date scope, compare the final seven calendar days with the preceding seven. Each rate is **sum(errors) / sum(requests)**, not an average of daily rates.
- **Estimated impact:** expected failures = `(previous errors / previous requests) × latest requests`; estimated excess = `latest errors − expected failures`. For search: `42,156 − (13,495 / 1,605,568 × 1,564,182) ≈ 29,009`. Use unrounded rates; round only the displayed counts. This assumes last week's rate held at this week's volume, not that traffic mix stayed the same or a specific change caused the errors.
- Require every expected region-day and nonzero traffic in both windows. Coverage assumes each service reports daily from every region seen for that service in the file; excluded services are named.
- Prioritize the largest rise of **at least 0.10 percentage points** with **at least 20 excess failed requests** (`recent errors − prior rate × recent requests`). Alphabetical service order breaks ties. These modest noise/impact floors are a transparent take-home heuristic, not statistical significance or an SLO.
- Short history, incomplete coverage, no traffic and changes below the thresholds produce qualified statements, not urgent tasks. A higher rate is an observed symptom; the export cannot establish a cause. The daily chart is the next evidence, followed by logs/deployment history outside this app.

## Upload format and privacy

A nonempty JSON array, one object per service, region and UTC day:

```json
[{"date":"2028-02-01","service":"worker","region":"eu","requests":1000,"errors":12,"p95_ms":180,"cost_usd":2.40}]
```

Dates must be valid `YYYY-MM-DD`; names must be nonempty strings. Requests/errors are nonnegative integers, errors ≤ requests. Latency and cost can be omitted or null. The dialog includes an example and sample download.

Uploads are analyzed **only in the browser** using the same aggregation module as the sample API. The last successful upload is stored in this tab's session storage; its URL is not shareable across tabs. If storage is unavailable, the app explains that refreshing requires reopening the file. Limits: 2 MiB, 3,660 calendar days, 50,000 expected service-region-day observations.

The verification fixture is **synthetic**, created for the requested acceptance rates because no verification file was supplied in the repository: booking-api has 70 failures / 14,000 requests, then 420 / 14,000. It is separate from the original sample.

## Data-cleaning decisions

The bundled [service-usage.json](data/service-usage.json) is the [take-home export](https://hiring.safeai.global/datasets/service-usage.json), covering Oct 1–30, 2026. Original source JSON stays intact.

**One judgment call — October 19:** `payments-api` reports **95,398 requests / 445 failures**, while `Payments-API` reports **588,035 / 737** for the same date and region. The usual `web-gateway` observation is missing. I excluded both conflicting records because the file gives no reliable way to assign that traffic. The missing gateway row does not prove it owns either record. Both service-day totals remain gaps, not zeroes; recovering them needs confirmation from the source owner.

| Situation | Decision |
| --- | --- |
| Service/region naming | Trim and lowercase. Key = date + service + region. |
| Identical duplicates (payments, Oct 12) | Count once. |
| Conflicting normalized keys (payments, Oct 19) | Quarantine all versions; do not guess which service owns the traffic. Web-gateway's missing row also remains a gap. |
| Invalid requests/errors | Exclude observation from every metric; record a note. Reject an upload with no usable observations. Invalid dates/names reject the file with a row-specific message. |
| Negative cost (search, Oct 9); missing latency (media-resize Oct 5, auth Oct 15) | Exclude only the affected metric. Sum spend in integer cents. Peak p95 is the maximum reported regional daily p95, not an aggregate percentile. |
| Missing observations | Leave gaps; observed zero stays zero. Partial days contribute available values, with coverage shown. |

Reconciliation: **241 raw rows → 238 usable / 240 expected observations**, **44,133,921 requests**, **167,073 errors**, **$16,616.27** from 237 priced observations.

## Checks and structure

```sh
npm test
npm install --prefix e2e
(cd e2e && npx playwright install chromium && npm test)
```

Node tests cover normalization, imports, weighted rates, priority thresholds, incomplete/short/zero-traffic windows, reference totals and the HTTP contract. The browser journey starts the real server and checks sample/booking-api evidence, keyboard drill-down, clearing filters, phone layout, uploaded numbers/notes/chart, invalid JSON/date recovery, refresh and sample reset. Browser dependencies are test-only.

Checks run: **15/15 Node tests**, `git diff --check`, and **the full Playwright journey in installed Chrome** (`PLAYWRIGHT_CHANNEL=chrome npm test --prefix e2e`). Tests cover unequal-volume and fractional impact estimates, October 19 exclusions, API evidence, both Inspect actions and keyboard focus/readout surviving chart resize. The priority fits at 1366×768; the page has no overflow at 320px. Independently summed both files' windows and calculated search's impact using Python.

**Clean-clone check:** cloned a temporary local Git snapshot of the submission, including uncommitted changes. Verified `npm start` without installing runtime dependencies, then all 15 tests and the browser walkthrough after `npm ci --prefix e2e`. The checkout remained clean. The walkthrough caught a keyboard-readout redraw issue; fixed it and passed again from a new clean clone. Chrome was used because the default Playwright headless executable was unavailable locally. The reviewer's original verification file remains unverified; booking-api uses the documented synthetic fixture.

`public/usage.js` owns normalization/aggregation; `public/dashboard.js` renders the UI and manages local upload state; `public/import-usage.js` validates uploads. `server.mjs` / `app.mjs` serve static assets and `GET /api/meta`, `/api/usage?service=search&start=2026-10-24&end=2026-10-30`, and `/api/source`.

**With another day:** calibrate the triage floors against service-specific SLOs and historical baselines with the operations lead. The current ranking is deliberately simple and does not prove root cause.
