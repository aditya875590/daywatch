import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUpload } from '../public/import-usage.js';
import { dashboard } from '../public/usage.js';
import { readFileSync } from 'node:fs';

const row = { date:'2027-02-01', service:'Export', region:'eu', requests:120, errors:6, cost_usd:1.25 };

test('booking verification fixture derives the requested rates and priority after import', () => {
  const text=readFileSync(new URL('../e2e/fixtures/daywatch-verification.json',import.meta.url),'utf8');
  const prepared=parseUpload(text), result=dashboard(prepared);
  assert.deepEqual(prepared.meta.services,['booking-api','cache-worker']);
  assert.equal(prepared.meta.end,'2026-11-14');
  assert.equal(result.insight.service,'booking-api');
  assert.equal(result.insight.previous,0.5);
  assert.equal(result.insight.recent,3);
  assert.equal(result.insight.delta,2.5);
  assert.equal(result.insight.previousErrors,70);
  assert.equal(result.insight.recentErrors,420);
  assert.equal(result.insight.recentRequests,14000);
  assert.equal(result.totals.requests,42000);
  assert.equal(result.totals.errors,504);
});

test('imports new dates and services, applies cleaning and recalculates every filter', () => {
  const other = {...row, date:'2027-02-02', service:'Worker', errors:0, cost_usd:null};
  const prepared = parseUpload('\uFEFF' + JSON.stringify([row, row, other]));
  const all = dashboard(prepared);
  assert.deepEqual(prepared.meta.services, ['export','worker']);
  assert.deepEqual([all.start, all.end], [row.date,other.date]);
  assert.equal(all.totals.requests,240);
  assert.equal(all.totals.errorRate,2.5);
  assert.equal(all.totals.spend,1.25);
  assert.equal(all.totals.peakP95,null);
  assert.equal(prepared.notes.filter(n=>n.issue==='Duplicate observation').length,1);
  assert.equal(dashboard(prepared,{service:'worker',start:other.date,end:other.date}).totals.requests,120);
});

test('rejects malformed and unusable imports with a useful error', () => {
  assert.throws(()=>parseUpload('['), /invalid JSON/i);
  for (const raw of [[], {}, 'hello', null]) {
    assert.throws(()=>parseUpload(JSON.stringify(raw)), /nonempty JSON array/);
  }
  for (const [bad, problem] of [[null,/Row 2 requires a JSON object/],[{...row,date:'2027-02-29'},/Row 2 requires a valid date/],
    [{...row,region:''},/Row 2 requires nonempty service and region/]]) {
    assert.throws(()=>parseUpload(JSON.stringify([row,bad])), problem);
  }
  assert.throws(()=>parseUpload(JSON.stringify([{...row,errors:121}])), /No usable records/);
  assert.throws(()=>parseUpload(JSON.stringify([row,{...row,date:'9999-12-31'}])), /smaller date ranges/);
});
