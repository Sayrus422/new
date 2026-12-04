// Offline launcher for the purchased package: serves the app on http://localhost:8080/app/
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wav': 'audio/wav', '.csv': 'text/csv; charset=utf-8' };
const PORT = Number(process.env.PORT ?? 8080);
http.createServer((req, res) => {
  let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (rel === '/' || rel === '/app') { res.writeHead(302, { location: '/app/' }); return res.end(); }
  if (rel.endsWith('/')) rel += 'index.html';
  const full = path.join(root, path.normalize(rel));
  if (!full.startsWith(root) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) { res.statusCode = 404; return res.end('not found'); }
  res.setHeader('content-type', MIME[path.extname(full)] ?? 'application/octet-stream');
  fs.createReadStream(full).pipe(res);
}).listen(PORT, '127.0.0.1', () => console.log(`Inspectra → http://localhost:${PORT}/app/  (Ctrl+C — выход)`));
