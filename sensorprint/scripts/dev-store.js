// Local emulation of the Vercel store: static public/ + api/*.js functions.
// Usage: node scripts/dev-store.js   (needs env vars, see STORE.md)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import './build-site.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon' };
const PORT = Number(process.env.PORT ?? 3000);

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const m = /^\/api\/([a-z-]+)$/.exec(url.pathname);
  if (m) {
    const file = path.join(root, 'api', `${m[1]}.js`);
    if (!fs.existsSync(file)) { res.statusCode = 404; return res.end('not found'); }
    const mod = await import(pathToFileURL(file).href);
    return mod.default(req, res);
  }
  const rel = url.pathname === '/' ? 'index.html' : path.normalize(url.pathname).replace(/^[/\\]+/, '');
  const full = path.join(root, 'public', rel);
  if (!full.startsWith(path.join(root, 'public')) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.statusCode = 404; return res.end('not found');
  }
  res.setHeader('content-type', MIME[path.extname(full)] ?? 'application/octet-stream');
  fs.createReadStream(full).pipe(res);
}).listen(PORT, '0.0.0.0', () => console.log(`SensorPrint store → http://localhost:${PORT}`));
