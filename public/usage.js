// One observation per UTC date, canonical service and region.
const dayMs = 86_400_000;
export function isoDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}
function shift(date, offset) {
  return new Date(Date.parse(date) + offset * dayMs).toISOString().slice(0, 10);
}
function days(start, end) {
  const result = [];
  for (let time = Date.parse(start); time <= Date.parse(end); time += dayMs) {
    result.push(new Date(time).toISOString().slice(0, 10));
  }
  return result;
}
const moneyValid = value => Number.isFinite(value) && value >= 0;
const countValid = value => Number.isSafeInteger(value) && value >= 0;
const canonical = value => typeof value === 'string' ? value.trim().toLowerCase() : '';

export function prepare(raw, { maxDays = Infinity, maxCoverage = Infinity } = {}) {
  if (!Array.isArray(raw) || !raw.length) throw Error('Expected a nonempty JSON array of service usage records.');
  const groups = new Map();
  const notes = [];
  function note(date, service, region, issue, action) {
    notes.push({ date, service, region, issue, action });
  }
  for (const [index, row] of raw.entries()) {
    const prefix = 'Row ' + (index + 1) + ' requires ';
    if (row === null || typeof row !== 'object' || Array.isArray(row)) throw Error(prefix + 'a JSON object.');
    const { date, requests, errors, p95_ms, cost_usd } = row;
    const service = canonical(row.service);
    const region = canonical(row.region);
    if (!isoDay(date)) throw Error(prefix + 'a valid date in YYYY-MM-DD format.');
    if (!service || !region) throw Error(prefix + 'nonempty service and region names.');
    const key = JSON.stringify([date, service, region]);
    if (!groups.has(key)) groups.set(key, new Map());
    const versions = groups.get(key);
    const values = JSON.stringify([requests, errors, p95_ms, cost_usd]);
    if (versions.has(values)) {
      note(date, service, region, 'Duplicate observation', 'Counted this identical service, date and region once.');
    } else {
      versions.set(values, { date, service, region, requests, errors, p95_ms, cost_usd });
    }
  }
  const rows = [];
  const services = new Map();
  const dates = new Set();
  for (const versions of groups.values()) {
    const row = versions.values().next().value;
    const { date, service, region } = row;
    dates.add(date);
    if (!services.has(service)) services.set(service, new Set());
    services.get(service).add(region);
    if (versions.size > 1) {
      note(date, service, region, 'Conflicting observations', 'Service names are case-insensitive. Excluded all differing versions: the file gives no reliable way to assign this traffic. We did not relabel it as another service. Source confirmation is needed to recover it.');
      continue;
    }
    if (!countValid(row.requests) || !countValid(row.errors) || row.errors > row.requests) {
      note(date, service, region, 'Invalid request or error count', 'Excluded this observation from all metrics.');
      continue;
    }
    if (!moneyValid(row.cost_usd)) {
      note(date, service, region, 'Unverified cost', 'Omitted the cost from reported spend. Kept traffic, errors and available latency.');
    }
    if (!moneyValid(row.p95_ms)) {
      note(date, service, region, 'Missing or invalid latency', 'Omitted latency from peak p95. Kept all other valid measurements.');
    }
    rows.push({ ...row, cents: moneyValid(row.cost_usd) ? Math.round(row.cost_usd * 100) : null,
      p95_ms: moneyValid(row.p95_ms) ? row.p95_ms : null });
  }
  if (!dates.size) throw Error('Dataset contains no dates.');
  const calendar = [...dates].sort();
  const pairs = [...services].flatMap(([service, regions]) => [...regions].map(region => ({ service, region })));
  const span = (Date.parse(calendar.at(-1)) - Date.parse(calendar[0])) / dayMs + 1;
  if (span > maxDays || span * pairs.length > maxCoverage) {
    throw Error('This file covers too many dates or service/region combinations. Split it into smaller date ranges.');
  }
  const known = new Set(groups.keys());
  for (const date of days(calendar[0], calendar.at(-1))) {
    for (const { service, region } of pairs) {
      if (!known.has(JSON.stringify([date, service, region]))) {
        note(date, service, region, 'Missing observation', 'No source row. Left a gap and made no estimate.');
      }
    }
  }
  const meta = { start: calendar[0], end: calendar.at(-1), services: [...services.keys()].sort(),
    regions: [...new Set(pairs.map(pair => pair.region))].sort(), rawCount: raw.length, usableCount: rows.length };
  return { rows, meta, pairs, notes: notes.sort((a, b) => a.date.localeCompare(b.date) || a.service.localeCompare(b.service)) };
}

function summarize(rows) {
  let requests = 0, errors = 0, cents = 0, priced = 0, peakP95 = null;
  for (const row of rows) {
    requests += row.requests;
    errors += row.errors;
    if (row.cents !== null) { cents += row.cents; priced++; }
    if (row.p95_ms !== null) peakP95 = Math.max(peakP95 ?? 0, row.p95_ms);
  }
  return { requests: rows.length ? requests : null, errors: rows.length ? errors : null,
    errorRate: requests ? 100 * errors / requests : null, spend: priced ? cents / 100 : null,
    peakP95, observed: rows.length, priced };
}

function byField(rows, field) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row[field])) groups.set(row[field], []);
    groups.get(row[field]).push(row);
  }
  return groups;
}

// A transparent triage heuristic, not an SLO or statistical significance test.
export const priorityRule = { minDelta: 0.1, minExcessErrors: 20 };
function deterioration(series, byService, end, windowDays) {
  const comparison = { ...priorityRule, eligible: 0, total: series.length, incomplete: [], noTraffic: [],
    status: 'short', insight: null };
  if (windowDays < 14) return comparison;
  const previousStart = shift(end, -13), recentStart = shift(end, -6);
  Object.assign(comparison, { previousStart, previousEnd: shift(recentStart, -1), recentStart, end });
  let largest = null;
  for (const entry of series) {
    const range = (byService.get(entry.service) || []).filter(r => r.date >= previousStart);
    const previous = summarize(range.filter(r => r.date < recentStart));
    const recent = summarize(range.filter(r => r.date >= recentStart));
    const expected = entry.regions.length * 7;
    if (previous.observed !== expected || recent.observed !== expected) {
      comparison.incomplete.push(entry.service);
      continue;
    }
    if (previous.errorRate === null || recent.errorRate === null) {
      comparison.noTraffic.push(entry.service);
      continue;
    }
    comparison.eligible++;
    const delta = recent.errorRate - previous.errorRate;
    const expectedErrors = previous.errors / previous.requests * recent.requests;
    const excessErrors = recent.errors - expectedErrors;
    if (delta + 1e-12 >= priorityRule.minDelta && excessErrors + 1e-9 >= priorityRule.minExcessErrors &&
      (!largest || delta > largest.delta || (delta === largest.delta && entry.service < largest.service))) {
      largest = { service: entry.service, previous: previous.errorRate, recent: recent.errorRate, delta,
        previousErrors: previous.errors, previousRequests: previous.requests,
        recentErrors: recent.errors, recentRequests: recent.requests, expectedErrors, excessErrors, expected,
        previousStart, previousEnd: shift(recentStart, -1), recentStart, end };
    }
  }
  return { ...comparison, insight: largest, status: largest ? 'priority' : comparison.eligible ? 'stable' : 'unavailable' };
}

export function dashboard(data, { service = '', start = data.meta.start, end = data.meta.end } = {}) {
  if (service && !data.meta.services.includes(service)) throw RangeError('Unknown service.');
  if (!isoDay(start) || !isoDay(end) || start > end || start < data.meta.start || end > data.meta.end)
    throw RangeError('Choose an inclusive date range within the dataset.');
  const calendar = days(start, end);
  const rows = data.rows.filter(r => (!service || r.service === service) && r.date >= start && r.date <= end);
  const pairs = data.pairs.filter(p => !service || p.service === service);
  const byService = byField(rows, 'service');
  const byDate = byField(rows, 'date');
  const services = [...byField(pairs, 'service')].map(([name, locations]) => {
    const regions = locations.map(p => p.region);
    return { service: name, regions, expected: calendar.length * regions.length, ...summarize(byService.get(name) || []) };
  }).sort((a, b) => (b.errors ?? -1) - (a.errors ?? -1) || a.service.localeCompare(b.service));
  const { insight, ...comparison } = deterioration(services, byService, end, calendar.length);
  return { start, end, service, expected: calendar.length * pairs.length, regionCount: new Set(pairs.map(p => p.region)).size,
    totals: summarize(rows), services,
    daily: calendar.map(date => ({ date, expected: pairs.length, ...summarize(byDate.get(date) || []) })),
    insight, comparison };
}
