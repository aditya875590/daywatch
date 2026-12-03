import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createApp } from './app.mjs';

export function loadApp() {
  const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
  const files = Object.fromEntries(readdirSync(new URL('./public/', import.meta.url)).map(name => [name, read('./public/' + name)]));
  return createApp(read('./data/service-usage.json'), files);
}

export function createDashboardServer() {
  const handle = loadApp();
  return createServer(async (req, res) => {
    try {
      const response = handle({ method: req.method, url: new URL(req.url, 'http://localhost').href });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      console.error(error.message);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Unable to load the dashboard.');
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  const server = createDashboardServer();
  server.on('error', error => {
    console.error('Daywatch could not start:', error.message);
    process.exitCode = 1;
  });
  server.listen(port, host, () => console.log('Daywatch is ready at http://' + host + ':' + server.address().port));
}
