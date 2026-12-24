// Test helpers: fixtures, and a tiny file server for tests/pages (the page users select text on).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.woff': 'font/woff', '.woff2': 'font/woff2', '.json': 'application/json' };

export const ROOT = path.resolve(import.meta.dirname, '..');
export const fixture = name => fs.readFileSync(path.join(import.meta.dirname, 'fixtures', name), 'utf8');

// Serves tests/pages on 127.0.0.1:port. Returns { base, proc: { kill } }; base is the sample page.
export function startStatic(port, dir = path.join(ROOT, 'tests', 'pages')) {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'source.html';
    const file = path.join(dir, rel);
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () =>
    resolve({ base: `http://127.0.0.1:${port}/source.html`, proc: { kill: () => server.close() } })));
}
