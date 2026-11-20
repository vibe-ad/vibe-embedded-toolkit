---
name: vibeco-embed-reporting-dashboard
description: Build a Vibe reporting dashboard inside a partner's own product - KPI totals, a time-series chart with a user-chosen granularity, a breakdown table by any reporting dimension, filters by advertiser, campaign and strategy, freshness, insights and export - on top of the Vibe public reporting API. Covers which routes to call, how to plan and cache asynchronous report jobs within the rate limits, which metrics can and cannot be rolled up, per-goal defaults, formatting, and the API gaps to report. Use together with vibeco-embed-component-building (generic component rules) whenever asked to build, extend or fix a reporting dashboard, a performance page, a campaign report or reporting insights. NOT for the token endpoint or client layer (use vibeco-embed-auth).
license: MIT
---

# Vibe embed reporting dashboard

A reporting dashboard is a **macro component**: a screen that composes several components (filters, KPI tiles, chart, breakdown table, insights, export) around one shared report query. Each part follows `vibeco-embed-component-building` (client layer, three-part split, contract, states, host look). This file adds what is specific to reporting: which data to fetch, how to plan it, and how to present it.

Read `vibeco-embed-component-building` first. Then resolve the live pages below through `https://developers.vibe.co/llms.txt`. They win over this file if details change.

- The Reporting tag and the reference pages of `POST /reports` and `GET /reports/{report_id}`.
- The reference pages of `GET /advertisers`, `GET /campaigns`, `GET /strategies`, `GET /creatives`.
- `https://developers.vibe.co/docs/api-concepts.md` and `https://developers.vibe.co/docs/pagination-rules.md`.

## 1. The information the dashboard is built from

| Need                                         | Route                                           | Scope              | Notes                                                                                |
| -------------------------------------------- | ----------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------ |
| Metrics over time, totals, breakdowns        | `POST /reports` then `GET /reports/{report_id}` | `reporting:read`   | Asynchronous job. The rows are in a file behind `download_url`.                      |
| Purchase-level detail (ROAS drill-down)      | `POST /reports/purchases`                       | `reporting:read`   | Synchronous, one advertiser, no pagination.                                          |
| Advertiser switcher                          | `GET /advertisers`                              | `advertisers:read` | Paginated with `limit` and `offset`.                                                 |
| Campaign filter, goal, delivery state, dates | `GET /campaigns?advertiser_id=`                 | `campaigns:read`   | Gives `goal`, `state`, `optimization_goal`, `attribution_window_in_hours`, `budget`. |
| Strategy filter, budgets for pacing          | `GET /strategies?campaign_id=`                  | `campaigns:read`   | `budget` and `budget_type` (`DAILY` or `GLOBAL`), `starts_at`, `ends_at`.            |
| Creative names and thumbnails in breakdowns  | `GET /creatives?id=`                            | `creatives:read`   | Up to 100 ids per call.                                                              |

Names come with the report when you ask for the `*_name` dimensions. Use the entity routes for the filter lists, the goals and the budgets, not to rename report rows.

There is no route for pacing, spend to date or delivery progress. Compute them from a report (spend) and the strategies (budget, budget type, dates), and say in the UI that it is an estimate.

## 2. The report job lifecycle

1. `POST /reports` with `advertiser_ids`, `start_date` (inclusive), `end_date` (**exclusive**), `metrics`, and the explicit `granularity`, `timezone`, `attribution_window`, `dimensions`, `filters` and `format: JSON`.
2. Poll `GET /reports/{report_id}` **no more than once every 10 seconds**, with backoff, until `READY` or `FAILED`. Stop polling when the component unmounts, and resume from the stored report id (section 7).
3. On `READY`, download `download_url` through the client layer's download helper. It is a pre-signed URL: never attach the Bearer token to it. The URL expires (`url_expiration_time`, about 24 h): never store it as the data, store the rows.
4. On `FAILED`, show `failure_reason.message` in the host's error style and offer a retry that creates a new report.
5. A 404 "Reports are not available yet for this advertiser" means no campaign was ever published. Show it as an **empty state** ("No data until a campaign is published"), not as an error.

The job runs in the browser, through the client layer, like every other Vibe call of the component. Two users rarely open the same filters at the same time, and a duplicate report is acceptable. What matters is that one browser does not create the same report twice: report creation is limited to about 20 per minute per account, and a report takes minutes. Section 7 says how to cache.

## 3. Plan the reports before writing the UI

Each widget does not get its own report. Build a small **query plan** from the current filters, and share each report between the widgets that can read it.

| Widget                                   | Report                                                                                                                                            |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chart and KPI totals of additive metrics | One report, chosen granularity, no dimension. Totals are sums of its rows.                                                                        |
| KPI totals of households and frequency   | See section 4: they cannot come from summing periods.                                                                                             |
| Breakdown table, one tab per dimension   | One report per **opened** tab, `granularity` set to cover the range, the dimension plus its `*_name`. Create it when the tab opens, not up front. |
| Comparison with the previous period      | Same report as the chart, on the previous range of the same length.                                                                               |

Rules:

- Ask only for the metrics the screen shows. Every distinct count (households) costs the platform memory on each report. Pick them from the goal defaults (section 5) and the columns the user turned on.
- Do not add two dimensions together unless the user asks for a cross table: rows multiply.
- The API has no sort and no row limit. Sort and keep the top N rows on your side, and say "Top 20 of 1 432 ZIP codes" instead of hiding the cut.
- Filters exist only on `campaign_id`, `strategy_id` and `event_source_id`, combined with AND. To show one creative or one channel, use the dimension and filter the rows yourself.
- Reporting across advertisers is a valid view, for example an agency's total across its brands. Let the user select one or several advertisers, send them in `advertiser_ids`, and add the `advertiser_name` dimension when they want to compare them side by side.
- With several advertisers selected, only part of the metrics keep their meaning:
  - **Keep** the delivery metrics: `spend`, `impressions`, `completed_views`, and the ratios recomputed from them (`cpm`, `view_through_rate`, `cost_per_completed_view`).
  - **Disable** `households` and `frequency`, unless the live docs say the API deduplicates them across advertisers. They are distinct counts per advertiser: summing them counts twice a household reached by two brands.
  - **Disable** the conversion metrics, their costs and `roas`. Each advertiser has its own pixel, events and attribution setup, and `number_of_custom_*` means something different for each one.
  - Show a disabled metric as `-`, with a tooltip saying it needs a single advertiser. Do not remove its column without saying why. This is what the Vibe app does.
- Whatever the selection, the data shown always matches the selected advertisers: they are part of every report input and every cache key. When the selection changes, never show the previous selection's rows as if they were current.

## 4. Granularity, time axis and roll-ups

Let the user choose the granularity, and send it.

- Offer `HOUR`, `DAY`, `WEEK` and `MONTH`. Default to `DAY`. Hide `HOUR` above a short range (for example 7 days) and `DAY` above a long one, rather than picking for the user silently. When you limit the choice, say why.
- Send the chosen granularity in `POST /reports`. Do not ask for `DAY` and group on the client.
- Plot **one point per returned period**, keyed by `impression_date` (the period start). Fill missing periods with zero for additive metrics and with a gap for ratios, so the axis stays regular.
- Label the axis for the granularity: hour and day, day, week start, month.
- Send the `timezone` explicitly, using the partner's or the account's timezone from the documented enum. The default is `UTC`, while the Vibe app shows `America/New_York`: say which timezone the chart uses.

Which metrics can be summed:

| Kind            | Metrics                                                                                           | Over several periods or rows                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Additive        | `spend`, `impressions`, `completed_views`, every `number_of_*`, `installs`, `amount_of_purchases` | Sum.                                                                                                                          |
| Ratios          | `cpm`, every `cost_per_*`, `view_through_rate`, `roas`                                            | Recompute from the summed parts (`cpm = spend / impressions × 1000`, `roas = amount_of_purchases / spend`...). Never average. |
| Distinct counts | `households`, `frequency`                                                                         | **Never sum.** Ask the API with a period that covers the whole range, and say when it is approximate.                         |

The API has no "whole range" granularity. Totals of `households` and `frequency` over an arbitrary range are therefore not available exactly. Either show them per period only, or use `MONTH` when the range matches calendar months, and report the gap (section 9).

## 5. Metrics to show first

Show the metrics that answer the campaign's goal (`goal` on `GET /campaigns`), and let the user add the others.

| Goal                 | Chart (left / right)     | Default table columns                                                                                                             |
| -------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| AWARENESS            | spend / cpm              | spend, impressions, households, cost per household, cpm, frequency, view-through rate                                             |
| SALES                | spend / roas             | spend, purchases, cost per purchase, amount of purchases, roas, sessions, cost per session, impressions                           |
| INSTALL              | spend / roas             | spend, installs, cost per install, signups, cost per signup, purchases, cost per purchase, amount of purchases, roas, impressions |
| TRAFFIC, RETARGETING | spend / cost per session | spend, sessions, cost per session, page views, impressions                                                                        |
| LEADS                | spend / cost per lead    | spend, leads, cost per lead, sessions, impressions                                                                                |
| ABM                  | spend / cpm              | spend, impressions, cpm, completed views                                                                                          |

When several campaigns with different goals are shown, default to spend and impressions.

Formatting, in the host's number formatting:

- Currency in USD with 2 decimals; below one cent, show `<$0.01`.
- `roas` as a multiplier with an `x` suffix (`3.2x`), never as a percentage.
- `view_through_rate` as a percentage with 2 decimals.
- Compact numbers (`1.3M`) on axes and tiles; full numbers in tables and exports.
- A missing or undefined value shows `-`, never `0` or `NaN`.
- Cost metrics and frequency are lower-is-better: sort them ascending by default and color their changes the other way.
- Give each metric a tooltip with its definition and formula.

## 6. Filters and date range

- Filters: advertisers (at least one; see section 3 for several), campaign, strategy, date range, attribution window, granularity. Keep them in the URL, as the host does for its other screens.
- Date presets: today, yesterday, last 7 days, last 30 days, this month, last month, custom. Default to the last 7 or 30 days.
- The API limits report windows to the last **45 days** (Reporting tag). Disable older dates in the picker and explain the limit; never fake older data. Check the live page for the exact rule.
- The previous-period comparison doubles the range. When the previous period falls outside the window, hide the comparison and say why.
- Clamp the range to the campaign's dates when one campaign is selected.
- `end_date` is exclusive: a picker range "1-7 March" sends `start_date=…-01`, `end_date=…-08`.
- `attribution_window` changes conversions and ROAS. Default it to the campaign's `attribution_window_in_hours` when one campaign is selected, otherwise expose it with the API default.

## 7. Cache in the browser, and freshness

A report is slow and its creation is rate-limited, so treat report rows as **job state that ends in data**, not as a plain read. Cache them in the browser with whatever the host already uses: its data-fetching and cache library when it has one, otherwise a small cache in the data access part (see `vibeco-embed-component-building`).

**Cache key.** One key per report input: tenant, advertiser, date range, granularity, timezone, attribution window, dimensions, filters, metrics, and API revision. Normalize it first (sorted metrics, dimensions and filter values, dates as `YYYY-MM-DD`), so that two widgets asking for the same report produce the same key.

**What to cache, per key:**

| Entry | Lifetime | Why |
| --- | --- | --- |
| The pending `report_id` | Until the report is `READY` or `FAILED` | A reload, a remount or a filter switched back resumes polling instead of creating a new report. |
| The rows and `completed_at` | Depends on the range, see below | Switching tabs, filters or advertisers back and forth shows the result at once, without a new report. |

**Rules:**

- **One job per key.** Before creating a report, look for cached rows, then for a pending `report_id`, then for a creation already in flight for that key. Share the in-flight promise between callers, so two widgets, a double mount or a fast double click create one report.
- **No automatic refetch.** Turn off the refetch on window focus, on reconnect and on remount that cache libraries often enable by default. A report is fetched again only when it is stale or when the user asks.
- **Staleness depends on the range.**
  - A range that ends before today never changes: keep its rows for the whole session.
  - A range that includes today goes stale after a refresh interval, for example 15 to 60 minutes. Choose the interval within the rate limit and the number of reports on the screen.
  - Count the age from `completed_at`, not from the download time.
- **Stale while refreshing.** When a key goes stale, keep showing its rows with a "refreshing" mark while the new report computes, then swap them.
- **Manual refresh.** Offer a refresh action. It replaces the entry of the current key only, and it is disabled while a report for that key is pending.
- **Persistence across reloads** is optional. Persist the pending `report_id` (for example in session storage) so a reload resumes the job. Persist rows only if the host already persists its cache. Either way, scope the stored entries by tenant and clear them on sign-out or tenant switch.
- **Bounded size.** Evict the least recently used entries beyond a few dozen reports. Breakdowns by ZIP or by segment can be large.
- **Rate limit.** The limit is per account, not per tab. When the client layer reports `rate_limited`, keep the pending inputs and retry after the delay it gives, and show "queued" rather than an error.

**Freshness in the UI:**

- Show **when the data was computed** (`completed_at` of the report), not the time of the page load nor a campaign's edit date.
- Recent hours can still move: segment and audience dimensions can lag by several hours (`Unknown` rows). Say so near the breakdowns.

## 8. Insights

Each insight is a sentence with the numbers it comes from and a link to the filtered view.

- Compare like with like: the same metric, the same granularity, the same length of period.
- Ignore rows with little spend before ranking ratios. For example, keep the rows that make up 95 % of the spend.
- Use an outlier rule (for example 1.5 × IQR) before calling something "above" or "below" the others.
- Pacing: compare spend to date with the strategies' budgets (`DAILY` × days, or `GLOBAL` × elapsed share of the flight).
- Delivery: flag campaigns whose `state` is `PAYMENT_ISSUE`, `BLOCKED` or `PENDING_REVIEW` next to their numbers.
- Never invent a cause. Say what changed, by how much, and over which periods.

## 9. Export

- CSV of what is on screen: the filters in a header, one column per visible metric, raw numbers (no `x`, no `$`, no compact form), and totals on a separate line.
- For a large export, create a report with `format: CSV` and give the user its `download_url`, rather than building the file from the rows.

## 10. Gaps to report, not to work around

Say in the handoff, and in the UI where it matters:

- no exact `households` and `frequency` over an arbitrary range (no "whole range" granularity);
- no sort or row limit on reports;
- no pacing or spend-to-date route;
- no freshness or data-latency field on a report;
- the 45-day window, when the user asks for longer ranges;
- the report row schema, when the live page does not document it.

## Handoff

Report, on top of the handoff of `vibeco-embed-component-building`:

- the query plan: which reports each screen creates, with their granularity, dimensions and metrics;
- how report jobs are cached in the browser (key, pending jobs, staleness, persistence), and how many reports a typical session creates compared with the rate limit;
- the granularities, timezone and attribution window offered, and their defaults;
- which totals are exact and which are approximate;
- the gaps of section 10 the dashboard hit.
