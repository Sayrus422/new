// Interactive playground: issue keys on the "server" (left), verify them
// 100% client-side in the browser (right) using keysmith/verify.
// Run: npm run demo   →  http://localhost:3000

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPair, issueLicense, createRevocationList } from '../src/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 3000);

// Ephemeral demo vendor key — regenerated on every start.
const vendor = generateKeyPair();
const revoked = new Set();

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const json = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  if (url.pathname === '/api/config') return json(200, { publicKey: vendor.publicKey, keyId: vendor.keyId });

  if (req.method === 'POST' && (url.pathname === '/api/issue' || url.pathname === '/api/revoke')) {
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 10_000) return json(413, { error: 'too large' });
    }
    let body;
    try { body = JSON.parse(raw || '{}'); } catch { return json(400, { error: 'bad json' }); }
    try {
      if (url.pathname === '/api/revoke') {
        if (body.id) revoked.add(String(body.id).slice(0, 32));
        return json(200, { revocationList: createRevocationList({ privateKey: vendor.privateKey, ids: [...revoked] }) });
      }
      const key = issueLicense({
        privateKey: vendor.privateKey,
        product: String(body.product || 'demo-app').slice(0, 64),
        licensee: body.licensee ? String(body.licensee).slice(0, 100) : undefined,
        email: body.email ? String(body.email).slice(0, 100) : undefined,
        expiresIn: body.expiresIn || undefined,
        features: Array.isArray(body.features) ? body.features.slice(0, 20).map(String) : undefined,
        seats: body.seats ? Math.min(10000, Number(body.seats)) : undefined,
        trial: Boolean(body.trial),
        issuedAt: body.issuedAt ? Number(body.issuedAt) : undefined,
      });
      return json(200, { key });
    } catch (e) {
      return json(400, { error: e.message });
    }
  }

  // static files: /  → examples/browser/index.html, /src/* → library
  let file = url.pathname === '/' ? '/examples/browser/index.html' : url.pathname;
  if (!file.startsWith('/src/') && !file.startsWith('/examples/browser/')) return json(404, { error: 'not found' });
  const full = path.join(root, path.normalize(file));
  if (!full.startsWith(root) || !fs.existsSync(full)) return json(404, { error: 'not found' });
  res.writeHead(200, { 'content-type': MIME[path.extname(full)] ?? 'application/octet-stream' });
  fs.createReadStream(full).pipe(res);
});

server.listen(PORT, '0.0.0.0', () => console.log(`Keysmith playground → http://localhost:${PORT}`));
