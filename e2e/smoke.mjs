import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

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
  browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin);
  await page.getByRole('button',{name:'Inspect search'}).click();
  await page.waitForFunction(()=>document.querySelector('#service').value==='search' &&
    document.querySelector('[data-metric="errorRate"]').getAttribute('aria-pressed')==='true');
  await page.getByRole('button',{name:'Oct 1 – Oct 30'}).click();
  await page.getByLabel('Start date').fill('2026-10-30');
  await page.getByLabel('End date').fill('2026-10-30');
  await page.getByRole('button',{name:'Apply range'}).click();
  await page.getByRole('cell',{name:'276,439',exact:true}).waitFor();
  await page.getByRole('cell',{name:'9,911',exact:true}).waitFor();
  await page.reload();
  await page.getByRole('cell',{name:'1,389 ms'}).waitFor();
  assert.equal(await page.getByLabel('Service filter').inputValue(),'search');
  await page.getByLabel('Search service table').fill('no-match');
  await page.getByText('No services match your search.').waitFor();
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('link',{name:'Data notes',exact:true}).click();
  await page.getByText('Conflicting observations',{exact:true}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Mobile page should fit viewport');
  const example = [
    {date:'2027-01-01', service:'first',region:'test',requests:200,errors:8,p95_ms:50,cost_usd:3.25},
    {date:'2027-01-02', service:'second',region:'test',requests:300,errors:2,p95_ms:100,cost_usd:1}
  ];
  async function selectFile(name, contents) {
    await page.getByRole('button',{name:'Upload JSON'}).click();
    await page.getByLabel('Usage JSON file').setInputFiles({name,mimeType:'application/json',buffer:Buffer.from(contents)});
    await page.getByRole('button',{name:'Analyze file'}).click();
  }
  await selectFile('new-usage.json',JSON.stringify(example));
  await page.getByText('new-usage.json',{exact:true}).waitFor();
  await page.getByRole('heading',{name:'first recorded 8 failed requests'}).waitFor();
  assert.equal(await page.getByLabel('Service filter').inputValue(),'');
  assert.equal(await page.locator('#metrics .metric-data strong').first().textContent(),'500');
  await page.getByLabel('Service filter').selectOption('second');
  await page.getByRole('cell',{name:'300',exact:true}).waitFor();
  await page.reload();
  await page.getByText('new-usage.json',{exact:true}).waitFor();
  assert.equal(await page.getByLabel('Service filter').inputValue(),'second');
  assert.equal(await page.getByRole('link',{name:'Source JSON'}).getAttribute('download'),'new-usage.json');
  await selectFile('invalid.json','{');
  await page.getByRole('alert').filter({hasText:'invalid JSON'}).waitFor();
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  await page.getByRole('cell',{name:'300',exact:true}).waitFor();
  await page.getByRole('button',{name:'Use sample'}).click();
  await page.getByRole('button',{name:'Inspect search'}).waitFor();
  assert.deepEqual(errors,[]);
  console.log('Browser smoke passed: filters, figures, notes, JSON upload, reload, error recovery and sample restore.');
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
