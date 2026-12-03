# Daywatch

A morning operations dashboard for the supplied October service export. Start with the **Operations watch** card. On the full dataset it flags `search`, whose request-weighted error rate rose from 0.84% during October 17–23 to 2.70% during October 24–30. **Inspect search** opens the daily error-rate chart for that service.

## Run

With Node.js 20 or newer installed, run this command from the repository root.

```sh
npm start
```

Open <http://127.0.0.1:3000>. No dependency installation, API keys or external services are required. Set `PORT` if port 3000 is occupied.

## What the page does

- Shows total requests, request-weighted error rate and reported USD spend for an inclusive date range and service. Each card includes reporting coverage or its error count.
- Plots daily requests, error rate or spend. Hover over a day or focus the chart and use the left and right arrow keys to read its value and partial coverage.
- Flags the service with the largest positive error-rate change between the last two complete seven-day windows within the selected dates. A service needs data for every expected region on every day of both weeks.
- Ranks services by failed requests. Search narrows the table. Selecting a service in the dropdown or the table updates the entire dashboard. Service and date filters are shareable in the URL.

## Analyze another file

Choose **Upload JSON**, select a file, then **Analyze file**. The date range and service filter reset to the new file. The metrics, chart, weekly comparison, searchable service table, source link and data notes all follow the selected dataset. For periods shorter than 14 days, the watch card identifies the service with the most failed requests when any are present.

Use a nonempty JSON array with one object per service, region and day. Dates use `YYYY-MM-DD`, service and region are strings, and requests and errors are nonnegative integer counts. The optional fields `p95_ms` and `cost_usd` accept nonnegative numbers. A missing value affects only its own metric. The upload dialog includes a sample row and a downloadable example.

The browser analyzes uploads locally with the same module used by the sample API. The last successful upload survives refresh in the same tab when session storage is available. Upload URLs refer to that tab’s copy of the file. Choose **Use sample** to switch back. A rejected upload preserves the current dashboard. The import supports files up to 2 MiB, 3,660 calendar days and 50,000 expected service-region-day observations.

## Source and data decisions

The bundled [service-usage.json](data/service-usage.json) is the [public take-home dataset](https://hiring.safeai.global/datasets/service-usage.json). It covers October 1–30, 2026. The API keeps the original export intact and normalizes on startup.

| Observation | Treatment |
| --- | --- |
| The October 12 payments record occurs twice with identical values. | Count it once. The observation key is UTC date, lowercase service and lowercase region. |
| On October 19, `Payments-API` and `payments-api` have different values for the same normalized key. The usual `web-gateway` row is also absent. | Quarantine both conflicting rows. Leave both service-day totals unavailable. The source does not identify the owner of the conflicting traffic. |
| October 9 has a negative search cost of −$130.28. | Exclude the unverified amount from reported spend. Retain traffic, errors and latency. A confirmed credit would change this policy. |
| Media-resize on October 5 and auth-api on October 15 have null p95 latency. | Exclude only the missing latency. Service peak p95 is the maximum reported daily regional p95. |
| A service has no usable record on a day. | Show a gap. An observed zero remains zero. The page reports coverage against all expected service/region/day observations. |

The full-period reconciliation is **241 raw rows → 238 usable observations** across 240 expected service-region-days. These contain **44,133,921 requests**, **167,073 errors** (0.37856%) and **$16,616.27 reported spend** from 237 priced observations. Spend is added in integer cents. Partial days contribute their available measurements.

## API and structure

| Route | Result |
| --- | --- |
| `GET /api/meta` | Service list, date bounds, source counts and data-quality notes |
| `GET /api/usage` | Totals, daily points, service breakdown and weekly comparison |
| `GET /api/usage?service=search&start=2026-10-24&end=2026-10-30` | The same shape for a service and inclusive date range |
| `GET /api/source` | Original JSON export |

`public/usage.js` owns normalization and aggregation. `app.mjs` maps routes to responses. `server.mjs` serves the API and the static HTML, CSS and JavaScript in `public/` from the same origin.

## Checks

```sh
npm test
```

The built-in Node test runner checks duplicate and conflicting records, missing values, weighted rates, the alert comparison, reference totals and the HTTP contract. The HTTP tests exercise Node's request parser using an in-memory stream.

GitHub Actions also runs a Chromium smoke test against the production server over HTTP. To run that check locally, use `npm install --prefix e2e`, then `(cd e2e && npx playwright install chromium && npm test)`. These browser dependencies are only needed for that check.

For a manual end-to-end check, start the app, select **Inspect search**, then set both date inputs to October 30. The table should show 276,439 requests, 9,911 errors and a peak p95 of 1,389 ms. Reload the page and check that the service and date selection persist.

## One thing I would change

I would add a source-issued observation ID and revision timestamp. That would let the importer reconcile corrections and recover the October 19 traffic once its owner is confirmed.
