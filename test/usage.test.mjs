import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prepare, dashboard } from '../public/usage.js';

const input = JSON.parse(readFileSync(new URL('../data/service-usage.json', import.meta.url)));
const sample = { date:'2026-10-01', service:'api', region:'east', requests:100, errors:5, p95_ms:25, cost_usd:1.25 };

test('normalized exact duplicates count once; conflicting keys are order-independent', () => {
  const alias = { ...sample, service:' API ' };
  const duplicate = prepare([sample, alias]);
  assert.equal(duplicate.rows.length, 1);
  assert.equal(duplicate.meta.services[0], 'api');
  const conflict = { ...alias, requests:120 };
  for (const rows of [[sample, conflict], [conflict, sample]]) {
    const result = dashboard(prepare(rows));
    assert.equal(result.totals.requests, null);
    assert.equal(result.daily[0].observed, 0);
    assert.equal(result.expected, 1);
  }
});

test('cost and latency faults are isolated; rate uses request weighting', () => {
  const second = { ...sample, region:'west', requests:900, errors:0, cost_usd:-37, p95_ms:null };
  const result = dashboard(prepare([sample, second])).totals;
  assert.deepEqual(result, {requests:1000, errors:5, errorRate:0.5, spend:1.25, peakP95:25, observed:2, priced:1});
  const zeros = dashboard(prepare([{ ...sample, requests:0, errors:0, cost_usd:0, p95_ms:0 }])).totals;
  assert.equal(zeros.errorRate,null);
  assert.equal(zeros.requests,0);
  assert.equal(zeros.spend,0);
  assert.equal(zeros.peakP95,0);
});

test('missing days remain gaps; a service with incomplete weeks cannot trigger the comparison', () => {
  const rows = Array.from({length:14}, (_,i)=>({...sample,date:'2026-10-'+String(i+1).padStart(2,'0'),errors:i<7?1:4}));
  assert.equal(dashboard(prepare(rows)).insight.delta, 3);
  rows.splice(8,1);
  const result=dashboard(prepare(rows));
  assert.equal(result.daily[8].requests,null);
  assert.equal(result.insight,null);
});

test('supplied export matches independently reconciled totals and service trend', () => {
  const prepared = prepare(input), result = dashboard(prepared);
  assert.equal(prepared.meta.rawCount,241);
  assert.equal(prepared.meta.services.length,8);
  assert.equal(prepared.notes.length,6);
  assert.equal(result.expected,240);
  assert.deepEqual(result.totals, { requests:44133921, errors:167073, errorRate:167073*100/44133921,
    spend:16616.27, peakP95:1389, observed:238, priced:237 });
  assert.equal(result.insight.service,'search');
  assert.equal(result.insight.delta.toFixed(2),'1.85');
  const incomplete=dashboard(prepared,{start:'2026-10-19',end:'2026-10-19',service:'web-gateway'});
  assert.equal(incomplete.totals.requests,null);
  assert.equal(incomplete.insight,null);
});
