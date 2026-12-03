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
  assert.equal(result.comparison.status,'unavailable');
  assert.deepEqual(result.comparison.incomplete,['api']);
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
  // Independent raw-row sums; these search windows have unique, valid keys.
  const weeks = [['2026-10-17','2026-10-23'],['2026-10-24','2026-10-30']].map(([start,end]) => {
    const rows = input.filter(r=>r.service==='search' && r.date>=start && r.date<=end);
    assert.equal(rows.length,7);
    return rows.reduce((sum,r)=>({requests:sum.requests+r.requests,errors:sum.errors+r.errors}),{requests:0,errors:0});
  });
  assert.deepEqual(weeks,[{requests:1605568,errors:13495},{requests:1564182,errors:42156}]);
  assert.equal(result.insight.previous,100*weeks[0].errors/weeks[0].requests);
  assert.equal(result.insight.recent,100*weeks[1].errors/weeks[1].requests);
  assert.equal(result.insight.previousRequests,weeks[0].requests);
  assert.equal(result.insight.recentErrors,weeks[1].errors);
  assert.equal(Math.round(result.insight.expectedErrors),13147);
  assert.equal(Math.round(result.insight.excessErrors),29009);
  assert.equal(result.comparison.eligible,6);
  assert.deepEqual(result.comparison.incomplete.sort(),['payments-api','web-gateway']);
  const incomplete=dashboard(prepared,{start:'2026-10-19',end:'2026-10-19',service:'web-gateway'});
  assert.equal(incomplete.totals.requests,null);
  assert.equal(incomplete.insight,null);
});

test('October 19 conflicting traffic is excluded rather than reassigned to the missing service', () => {
  const prepared=prepare(input);
  const rawConflict=input.filter(r=>r.date==='2026-10-19' && r.service.toLowerCase()==='payments-api');
  assert.deepEqual(rawConflict.map(r=>r.requests).sort((a,b)=>a-b),[95398,588035]);
  for (const service of ['payments-api','web-gateway']) {
    const result=dashboard(prepared,{service,start:'2026-10-19',end:'2026-10-19'});
    assert.equal(result.totals.requests,null);
    assert.equal(result.totals.errors,null);
    assert.equal(result.daily[0].observed,0);
  }
  const conflict=prepared.notes.find(n=>n.issue==='Conflicting observations');
  assert.match(conflict.action,/no reliable way to assign this traffic/);
  assert.ok(prepared.notes.some(n=>n.service==='web-gateway' && n.date==='2026-10-19' && n.issue==='Missing observation'));
});

const fortnight = (service, requests, before, after) => Array.from({length:14},(_,i)=>({
  ...sample, service, date:'2028-03-'+String(i+1).padStart(2,'0'), requests, errors:i<7?before:after
}));

test('impact estimates use the previous weighted rate at recent volume, without rounding the rate', () => {
  // Baseline: 21/21,000 = 0.1%; recent: 42/7,000 = 0.6%.
  // Expect 7 at baseline volume-adjusted rate, so 35 excess, not the raw 21 rise.
  const rows=fortnight('worker',1000,3,6).map((r,i)=>i<7?{...r,requests:3000}:r);
  const result=dashboard(prepare(rows)).insight;
  assert.equal(result.expectedErrors,7);
  assert.equal(result.excessErrors,35);
  assert.notEqual(result.excessErrors,result.recentErrors-result.previousErrors);
  // Fractional expected counts must be retained until presentation.
  rows[0].requests=3001;
  const fractional=dashboard(prepare(rows)).insight;
  assert.equal(fractional.expectedErrors,21/21001*7000);
  assert.equal(fractional.excessErrors,42-fractional.expectedErrors);
});

test('priority suppresses tiny rises and low-impact spikes, but uses percentage points to rank meaningful changes', () => {
  const tiny = fortnight('tiny',100000,1000,1001);
  const lowImpact = fortnight('small',10,0,1);
  for (const rows of [tiny,lowImpact,fortnight('steady',1000,10,10),fortnight('better',1000,20,10)]) {
    const result=dashboard(prepare(rows));
    assert.equal(result.insight,null);
    assert.equal(result.comparison.status,'stable');
  }
  const result=dashboard(prepare([...tiny,...lowImpact,
    ...fortnight('alpha',1000,10,15),...fortnight('beta',1000,10,30)]));
  assert.equal(result.insight.service,'beta');
  assert.equal(result.insight.delta,2);
  assert.equal(result.insight.excessErrors,140);
  assert.equal(result.insight.previousErrors,70);
  assert.equal(result.insight.recentRequests,7000);
  const tied=dashboard(prepare([...fortnight('zeta',1000,10,30),...fortnight('alpha',2000,20,60)]));
  assert.equal(tied.insight.service,'alpha');
  assert.equal(dashboard(prepare(fortnight('boundary',10000,20,30))).insight.service,'boundary');
});

test('short selections and zero-traffic weeks explicitly explain unavailable evidence', () => {
  const rows=fortnight('new-service',1000,10,30);
  const short=dashboard(prepare(rows),{start:'2028-03-08'});
  assert.equal(short.insight,null);
  assert.equal(short.comparison.status,'short');
  const zero=dashboard(prepare(rows.map((r,i)=>i<7?{...r,requests:0,errors:0}:r)));
  assert.equal(zero.comparison.status,'unavailable');
  assert.deepEqual(zero.comparison.noTraffic,['new-service']);
});

test('comparison weights variable traffic, includes every region, and respects selected end date', () => {
  const rows=fortnight('worker',1000,10,30);
  rows[0]={...rows[0],requests:10000,errors:0};
  const result=dashboard(prepare(rows));
  assert.equal(result.insight.previous,100*60/16000);
  assert.equal(result.insight.recent,3);
  const partialRegion=dashboard(prepare([...rows,{...rows[0],region:'west'}]));
  assert.equal(partialRegion.comparison.status,'unavailable');
  const extended=prepare([...rows,{...rows[0],date:'2028-03-15'}]);
  const selected=dashboard(extended,{end:'2028-03-14'});
  assert.equal(selected.insight.end,'2028-03-14');
  assert.equal(selected.insight.previousStart,'2028-03-01');
});
