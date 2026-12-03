import { prepare, dashboard } from './public/usage.js';

const mime = { html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml' };
const json = (value, status = 200) => Response.json(value, { status });

export function createApp(raw, files) {
  const data = prepare(JSON.parse(raw));
  return function handle(request) {
    const { pathname, searchParams } = new URL(request.url);
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET' } });
    if (pathname === '/api/meta') return json({ ...data.meta, notes: data.notes });
    if (pathname === '/api/usage') {
      const params = Object.fromEntries(searchParams);
      if (Object.keys(params).some(k => !['service', 'start', 'end'].includes(k))) return json({ error: 'Unknown filter.' }, 400);
      try { return json(dashboard(data, params)); }
      catch (e) { if (e instanceof RangeError) return json({ error: e.message }, 400); throw e; }
    }
    if (pathname === '/api/source') return new Response(raw, { headers: { 'Content-Type': 'application/json' } });
    const file = pathname === '/' ? 'index.html' : pathname.slice(1);
    if (!Object.hasOwn(files, file)) return json({ error: 'Not found.' }, 404);
    return new Response(files[file], { headers: {
      'Content-Type': mime[file.split('.').pop()] + '; charset=utf-8', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'self'"
    } });
  };
}
