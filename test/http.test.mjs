import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Duplex } from 'node:stream';
import { createDashboardServer } from '../server.mjs';

// Feed the production Node HTTP parser a complete request, without reserving a TCP port.
function exchange(server, path, method = 'GET') {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let sent = false;
    const socket = new Duplex({
      read() {
        if (sent) return;
        sent = true;
        this.push(method+' '+path+' HTTP/1.0\r\nHost: localhost\r\nConnection: close\r\n\r\n');
      },
      write(chunk, encoding, done) { chunks.push(Buffer.from(chunk)); done(); }
    });
    socket.on('error',reject);
    socket.on('finish',()=>{
      const response=Buffer.concat(chunks).toString();
      const split=response.indexOf('\r\n\r\n');
      resolve({ status:Number(response.split(' ')[1]), body:response.slice(split+4) });
    });
    server.emit('connection',socket);
  });
}

test('page, assets, dataset and filtered API are served through the HTTP entry point', async () => {
  const server=createDashboardServer();
  const page=await exchange(server,'/');
  assert.equal(page.status,200);
  assert.match(page.body,/id="overview"/);
  for(const [, path] of page.body.matchAll(/(?:src|href)="(\/[^"#]+)"/g)) {
    assert.equal((await exchange(server,path)).status,200,path);
  }
  assert.equal(JSON.parse((await exchange(server,'/api/source')).body).length,241);
  assert.equal(JSON.parse((await exchange(server,'/api/meta')).body).services.length,8);
  const response = await exchange(server,'/api/usage?service=search&start=2026-10-30&end=2026-10-30');
  assert.equal(response.status,200);
  const data=JSON.parse(response.body);
  assert.equal(data.services.length,1);
  assert.equal(data.daily.length,1);
  assert.equal(data.totals.errors,9911);
  assert.equal(data.totals.requests,276439);
  assert.equal(data.totals.peakP95,1389);
});
test('invalid input returns an error and unlisted files are inaccessible', async () => {
  const server=createDashboardServer();
  for (const query of ['service=unknown','start=2026-09-31','end=2027-01-01','start=2026-10-20&end=2026-10-01','typo=1']) {
    assert.equal((await exchange(server,'/api/usage?'+query)).status,400,query);
  }
  assert.equal((await exchange(server,'/api/usage','POST')).status,405);
  assert.equal((await exchange(server,'/server.mjs')).status,404);
});
