// Gated download: only a valid Inspectra commercial license unlocks the package.
import fs from 'node:fs';
import path from 'node:path';
import { handler, send, sellerPublicKey, PRODUCT, PACKAGE_FILE } from '../server/store.js';
import { verifyLicense } from '../server/keysmith/index.js';

const local = new URL(`../downloads/${PACKAGE_FILE}`, import.meta.url);

function packagePath() {
  const candidates = [local, path.join(process.cwd(), 'downloads', PACKAGE_FILE)];
  for (const p of candidates) if (fs.existsSync(p)) return p;
  return null;
}

export default handler('GET', async (req, res) => {
  const key = new URL(req.url, 'http://x').searchParams.get('key') ?? '';
  const result = await verifyLicense(key, { publicKey: sellerPublicKey(), product: PRODUCT });
  if (!result.valid) return send(res, 403, { error: `Лицензия недействительна (${result.reason})` });
  const file = packagePath();
  if (!file) return send(res, 500, { error: 'Пакет отсутствует на сервере' });
  res.statusCode = 200;
  res.setHeader('content-type', 'application/gzip');
  res.setHeader('content-disposition', `attachment; filename="${PACKAGE_FILE}"`);
  res.setHeader('cache-control', 'private, no-store');
  res.end(fs.readFileSync(file));
});
