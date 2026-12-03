import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const server = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], {
  cwd: new URL('../', import.meta.url), env: { ...process.env, HOST:'127.0.0.1', PORT:'0' },
  stdio: ['ignore', 'pipe', 'inherit']
});
let browser;
try {
  const lines = createInterface({ input: server.stdout });
  const abort = new AbortController();
  const timeout = setTimeout(()=>abort.abort(), 10000);
  let ready;
  try {
    [ready] = await Promise.race([
      once(lines, 'line', { signal:abort.signal }),
      once(server, 'exit', { signal:abort.signal }).then(([code])=>{ throw Error('Server exited with '+code); })
    ]);
  } finally { clearTimeout(timeout); abort.abort(); lines.close(); }
  const origin = ready.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(origin,'The production server must report its bound address.');
  browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || undefined});
  const page = await browser.newPage({viewport:{width:1366,height:768}});
  async function screenshot(name) {
    if (!process.env.SCREENSHOT_DIR) return;
    mkdirSync(process.env.SCREENSHOT_DIR,{recursive:true});
    await page.screenshot({path:join(process.env.SCREENSHOT_DIR,name+'.png'),fullPage:true});
  }
  const errors = [];
  const unexpectedRequests = [];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{
    if (request.method()!=='GET' || !request.url().startsWith(origin+'/')) unexpectedRequests.push(request.url());
  });
  await page.goto(origin);
  await page.getByRole('button',{name:'Inspect search'}).waitFor();
  await page.getByRole('heading',{name:'Morning overview',exact:true}).waitFor();
  assert.equal(await page.locator('header #open-upload').count(),1);
  await page.getByText('Filters apply to the finding, metrics, chart and table.',{exact:true}).waitFor();
  assert.equal(await page.locator('#reporting-date').textContent(),'Oct 30, 2026');
  const watch = page.locator('#insight');
  for (const evidence of ['Investigate search','0.84%','2.70%','1.85','percentage points',
    'Oct 17 – Oct 23, 2026','Oct 24 – Oct 30, 2026','13,495 failed / 1,605,568 requests',
    '42,156 failed / 1,564,182 requests','6 of 8 services comparable','does not establish a cause']) {
    assert.ok((await watch.textContent()).includes(evidence),evidence);
  }
  const button=page.getByRole('button',{name:'Inspect search'});
  const priorityBox=await page.locator('.focus').boundingBox();
  assert.ok(priorityBox.y+priorityBox.height<=768,'Priority, evidence and action fit a 1366×768 laptop');
  assert.equal(await page.locator('#finding-status').textContent(),'Needs attention');
  for (const text of ['Estimated excess failures','≈ 29,009','42,156 observed − ≈ 13,147 expected']) {
    assert.ok((await page.locator('.impact').textContent()).includes(text),text);
  }
  await screenshot('sample-desktop');
  await button.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('#service').value==='search' &&
    document.querySelector('[data-metric="errorRate"]').getAttribute('aria-pressed')==='true');
  assert.equal(await page.locator('#chart-subtitle').textContent(),'search');
  assert.equal(await page.locator('#chart-y-label').textContent(),'Error rate (%)');
  assert.equal(await page.locator('.axis-x').textContent(),'Date (UTC)');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'trend');
  await page.locator('[data-day="0"]').focus();
  await page.keyboard.press('End');
  assert.ok((await page.locator('#chart-readout').textContent()).includes('Oct 30 · 3.59%'));
  await page.setViewportSize({width:1346,height:768});
  await page.waitForFunction(()=>{
    const plot=document.querySelector('#plot');
    return Number(plot.getAttribute('viewBox').split(' ')[2])===Math.round(plot.getBoundingClientRect().width);
  });
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.day),'29','Chart resize must preserve keyboard focus');
  assert.ok((await page.locator('#chart-readout').textContent()).includes('Oct 30 · 3.59%'));
  await page.keyboard.press('ArrowLeft');
  assert.ok((await page.locator('#chart-readout').textContent()).includes('Oct 29'));
  await page.getByRole('button',{name:'Oct 1 – Oct 30'}).click();
  await page.getByLabel('Start date').fill('2026-10-30');
  await page.getByLabel('End date').fill('2026-10-30');
  await page.getByRole('button',{name:'Apply range'}).click();
  await page.getByRole('cell',{name:'276,439',exact:true}).waitFor();
  await page.getByRole('cell',{name:'9,911',exact:true}).waitFor();
  await page.getByRole('heading',{name:'Not enough history to compare'}).waitFor();
  await page.reload();
  await page.getByRole('cell',{name:'1,389 ms'}).waitFor();
  assert.equal(await page.getByLabel('Service filter').inputValue(),'search');
  await page.getByLabel('Search service table').fill('no-match');
  await page.getByText('No services match your search.').waitFor();
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('link',{name:'Data notes',exact:true}).click();
  await page.getByText('Conflicting observations',{exact:true}).waitFor();
  assert.ok((await page.locator('#notes-scope').textContent()).startsWith('Whole file'));
  const conflict=await page.locator('#note-list li').filter({hasText:'Conflicting observations'}).textContent();
  assert.ok(conflict.includes('payments-api · ap-south-1 · Oct 19, 2026'));
  const judgment=await page.locator('#judgment').textContent();
  for (const text of ['Oct 19, 2026','payments-api','web-gateway','no reliable way to assign that traffic','gaps, not zeroes']) {
    assert.ok(judgment.includes(text),text);
  }
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Mobile page should fit viewport');
  const example = [
    ...Array.from({length:14},(_,i)=>({
      date:'2028-02-'+String(i+1).padStart(2,'0'),service:'atlas',region:'north',
      requests:i<7?100:200,errors:i<7?1:8,p95_ms:i===0?null:50,cost_usd:1
    })),
    ...Array.from({length:14},(_,i)=>({
      date:'2028-02-'+String(i+1).padStart(2,'0'),service:'beacon',region:'south',
      requests:300,errors:i<7?3:6,p95_ms:100,cost_usd:2
    }))
  ];
  async function selectFile(name, contents) {
    await page.getByRole('button',{name:'Upload JSON'}).click();
    await page.getByLabel('Usage JSON file').setInputFiles({name,mimeType:'application/json',buffer:Buffer.from(contents)});
    await page.getByRole('button',{name:'Analyze file'}).click();
  }
  await selectFile('new-usage.json',JSON.stringify(example));
  await page.getByText('new-usage.json',{exact:true}).waitFor();
  await page.getByRole('heading',{name:'Investigate atlas',exact:true}).waitFor();
  assert.equal(await page.getByLabel('Service filter').inputValue(),'');
  assert.deepEqual(await page.locator('#service option').allTextContents(),['All services','atlas','beacon']);
  assert.equal(await page.locator('#reporting-date').textContent(),'Feb 14, 2028');
  assert.equal(await page.locator('#date-label').textContent(),'Feb 1 – Feb 14');
  // Independent fixture arithmetic: 7*(100+200+300+300) requests,
  // 7*(1+8+3+6) failures. Atlas: 7/700 -> 56/1400, or 1% -> 4%.
  assert.deepEqual(await page.locator('#metrics .metric-data strong').allTextContents(),['6.3K','2.00%','$42.00']);
  assert.ok((await page.locator('#metrics').textContent()).includes('126 failed requests'));
  for (const evidence of ['1.00%','4.00%','+3.00','7 failed / 700 requests','56 failed / 1,400 requests','2 of 2 services comparable']) {
    assert.ok((await watch.textContent()).includes(evidence),evidence);
  }
  assert.equal(await page.locator('#plot [data-day]').count(),14);
  assert.equal(await page.locator('[data-metric="requests"]').getAttribute('aria-pressed'),'true');
  await page.getByRole('link',{name:'Data notes',exact:true}).click();
  await page.getByText('Missing or invalid latency',{exact:true}).waitFor();
  assert.equal(await page.locator('#judgment').isVisible(),false);
  assert.ok((await page.locator('#note-list').textContent()).includes('atlas · north · Feb 1, 2028'));
  assert.equal(await page.getByText('Conflicting observations',{exact:true}).count(),0);
  assert.ok((await page.locator('#notes-scope').textContent()).includes('28 source rows · 28 usable observations'));
  await page.getByRole('link',{name:'Overview',exact:true}).click();
  await page.getByRole('button',{name:'Inspect atlas'}).click();
  await page.waitForFunction(()=>document.querySelector('#service').value==='atlas');
  await page.getByRole('cell',{name:'2,100',exact:true}).waitFor();
  assert.equal(await page.locator('#chart-subtitle').textContent(),'atlas');
  assert.equal(await page.locator('[data-metric="errorRate"]').getAttribute('aria-pressed'),'true');
  assert.equal(await page.getByRole('link',{name:'Source JSON'}).getAttribute('download'),'new-usage.json');
  const beforeInvalid = await page.locator('#overview').textContent();
  await selectFile('invalid.json','{');
  await page.getByRole('alert').filter({hasText:'invalid JSON'}).waitFor();
  assert.ok((await page.locator('#upload-error').textContent()).includes('brackets, quotes and commas'));
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal(await page.locator('#overview').textContent(),beforeInvalid);
  await selectFile('bad-date.json',JSON.stringify([{...example[0],date:'2028-02-30'}]));
  await page.getByRole('alert').filter({hasText:'Row 1 requires a valid date in YYYY-MM-DD format'}).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#overview').textContent(),beforeInvalid);
  await page.reload();
  await page.getByRole('cell',{name:'2,100',exact:true}).waitFor();
  assert.equal(await page.locator('#dataset-name').textContent(),'new-usage.json');
  assert.equal(await page.locator('#reporting-date').textContent(),'Feb 14, 2028');
  assert.equal(await page.getByLabel('Service filter').inputValue(),'atlas');
  assert.deepEqual(await page.locator('#metrics .metric-data strong').allTextContents(),['2.1K','3.00%','$14.00']);
  await page.getByLabel('Search service table').fill('no-match');
  await page.getByRole('button',{name:'Use sample'}).click();
  await page.getByRole('button',{name:'Inspect search'}).waitFor();
  assert.equal(await page.locator('#dataset-name').textContent(),'service-usage.json');
  assert.equal(await page.locator('#reporting-date').textContent(),'Oct 30, 2026');
  assert.equal(await page.getByLabel('Service filter').inputValue(),'');
  assert.equal(await page.getByLabel('Search service table').inputValue(),'');
  assert.equal(await page.locator('#date-label').textContent(),'Oct 1 – Oct 30');
  assert.equal(await page.locator('#service option').count(),9);
  assert.equal(await page.locator('#plot [data-day]').count(),30);
  assert.equal(await page.locator('[data-metric="requests"]').getAttribute('aria-pressed'),'true');
  assert.equal(await page.getByRole('link',{name:'Source JSON'}).getAttribute('href'),'/api/source');
  assert.equal(new URL(page.url()).search,'');
  await page.setViewportSize({width:320,height:740});
  await page.evaluate(()=>scrollTo(0,0));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'320px overview should fit viewport');
  assert.ok((await page.getByRole('button',{name:'Inspect search'}).boundingBox()).y<740,'Priority action is on the first phone screen');
  await screenshot('sample-mobile');
  await page.getByRole('link',{name:'Data notes',exact:true}).click();
  await page.getByText('Conflicting observations',{exact:true}).waitFor();
  // Exercise the non-alert states through the same importer and UI.
  const steady=example.map(r=>({...r,requests:1000,errors:10}));
  await selectFile('steady.json',JSON.stringify(steady));
  await page.getByRole('heading',{name:'No meaningful deterioration to prioritize'}).waitFor();
  assert.equal(await page.locator('#inspect').count(),0);
  await selectFile('incomplete.json',JSON.stringify(steady.filter(r=>r.date!=='2028-02-08')));
  await page.getByRole('heading',{name:'Weekly comparison unavailable'}).waitFor();
  assert.ok((await watch.textContent()).includes('0 of 2 services comparable'));
  assert.ok((await watch.textContent()).includes('Incomplete coverage: atlas, beacon'));
  await page.getByRole('button',{name:'Use sample'}).click();
  await page.getByRole('button',{name:'Inspect search'}).waitFor();
  // Synthetic verification fixture: 70/14,000 -> 420/14,000 = 0.50% -> 3.00%.
  const verification=readFileSync(new URL('./fixtures/daywatch-verification.json',import.meta.url),'utf8');
  await page.setViewportSize({width:1366,height:768});
  await selectFile('daywatch-verification.json',verification);
  await page.getByRole('heading',{name:'Investigate booking-api',exact:true}).waitFor();
  assert.equal(await page.locator('#dataset-name').textContent(),'daywatch-verification.json');
  assert.equal(await page.locator('#reporting-date').textContent(),'Nov 14, 2026');
  for (const text of ['Estimated excess failures','≈ 350','420 observed − ≈ 70 expected']) {
    assert.ok((await page.locator('.impact').textContent()).includes(text),text);
  }
  for (const evidence of ['0.50%','3.00%','+2.50 percentage points','70 failed / 14,000 requests','420 failed / 14,000 requests']) {
    assert.ok((await watch.textContent()).includes(evidence),evidence);
  }
  assert.deepEqual(await page.locator('#service option').allTextContents(),['All services','booking-api','cache-worker']);
  assert.ok((await page.locator('#table-body tr').first().textContent()).includes('booking-api'));
  await screenshot('booking-desktop');
  await page.getByRole('button',{name:'Inspect booking-api'}).click();
  await page.waitForFunction(()=>document.querySelector('#service').value==='booking-api');
  assert.equal(await page.locator('#chart-subtitle').textContent(),'booking-api');
  assert.equal(await page.locator('#chart-y-label').textContent(),'Error rate (%)');
  assert.ok((await page.locator('#scope').textContent()).includes('Showing booking-api'));
  assert.equal(await page.locator('[data-metric="errorRate"]').getAttribute('aria-pressed'),'true');
  await page.getByRole('cell',{name:'28,000',exact:true}).waitFor();
  await page.locator('[data-day="0"]').focus();
  await page.keyboard.press('End');
  assert.ok((await page.locator('#chart-readout').textContent()).includes('Nov 14 · 3.00%'));
  await page.getByRole('button',{name:'Clear filters',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#service').value==='');
  assert.equal(await page.locator('#table-body tr').count(),2);
  assert.equal(await page.locator('#dataset-name').textContent(),'daywatch-verification.json');
  assert.equal(await page.locator('#clear-filters').isVisible(),false);
  const working=await page.locator('#overview').textContent();
  await selectFile('invalid.json','{"wrong":');
  await page.getByRole('alert').filter({hasText:'invalid JSON'}).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#overview').textContent(),working);
  await page.reload();
  await page.getByRole('button',{name:'Inspect booking-api'}).waitFor();
  await page.getByRole('button',{name:'Use sample'}).click();
  await page.getByRole('button',{name:'Inspect search'}).waitFor();
  assert.equal(await page.locator('#title').textContent(),'Morning overview');
  assert.equal(await page.locator('#dataset-name').textContent(),'service-usage.json');
  assert.equal(await page.locator('#service').inputValue(),'');
  assert.equal(await page.locator('#date-label').textContent(),'Oct 1 – Oct 30');
  assert.deepEqual(errors,[]);
  assert.deepEqual(unexpectedRequests,[],'Uploads must stay local; only same-origin GET requests are allowed');
  console.log('Browser journey passed: laptop/mobile layout, sample and booking-api evidence, keyboard drill-down, clear filters, upload figures/notes/chart, invalid-file recovery, refresh and sample restore.');
} finally {
  try { await browser?.close(); }
  finally {
    if (server.exitCode===null && server.signalCode===null) {
      const closed=once(server,'exit');
      server.kill();
      await Promise.race([closed,delay(2000,undefined,{ref:false})]);
    }
  }
}
