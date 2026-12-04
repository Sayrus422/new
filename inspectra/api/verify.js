// Checks a customer's license key (used by "Already a customer?").
import { handler, send, readJson, sellerPublicKey, PRODUCT, PACKAGE_FILE } from '../server/store.js';
import { verifyLicense } from '../server/keysmith/index.js';

export default handler('POST', async (req, res) => {
  const b = await readJson(req);
  const key = String(b.key ?? '').replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
  const r = await verifyLicense(key, { publicKey: sellerPublicKey(), product: PRODUCT });
  if (!r.valid) return send(res, 200, { valid: false, reason: r.reason });
  const l = r.license;
  send(res, 200, {
    valid: true,
    licensee: l.licensee ?? l.email,
    plan: l.features?.[0],
    seats: l.seats,
    id: l.id,
    issued: l.issuedAt,
    download: `/api/download?key=${encodeURIComponent(key)}`,
    file: PACKAGE_FILE,
  });
});
