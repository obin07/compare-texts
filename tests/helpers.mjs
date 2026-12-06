// Test helpers: a tiny static file server for the built page (no backend needed) and fixtures.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.woff': 'font/woff', '.woff2': 'font/woff2', '.json': 'application/json' };

export const ROOT = path.resolve(import.meta.dirname, '..');
export const fixture = name => fs.readFileSync(path.join(import.meta.dirname, 'fixtures', name), 'utf8');

// Serves dir (default dist/web) on 127.0.0.1:port. Returns { base, proc: { kill } } like the old helper.
export function startStatic(port, dir = path.join(ROOT, 'dist', 'web')) {
  if (dir.endsWith('web') && !fs.existsSync(path.join(dir, 'app.html'))) throw new Error(`${dir}/app.html not found: run "npm run build" first`);
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'app.html';
    const file = path.join(dir, rel);
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () =>
    resolve({ base: `http://127.0.0.1:${port}/app.html`, proc: { kill: () => server.close() } })));
}
