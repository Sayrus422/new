// Checks the TON blockchain for the order's payment and returns the license.
import { handler, send, readJson, readOrder, findPayment, licenseForPayment, PACKAGE_FILE } from '../server/store.js';

export default handler('POST', async (req, res) => {
  const b = await readJson(req);
  const { order } = readOrder(b.token);
  const tx = await findPayment(order);
  if (!tx) {
    const expired = Date.now() / 1000 > order.expiresAt;
    return send(res, 200, { paid: false, expired, order });
  }
  if (tx.underpaid) {
    return send(res, 200, { paid: false, underpaid: true, received: tx.received, currency: tx.currency, order });
  }
  const key = licenseForPayment(order, tx);
  send(res, 200, {
    paid: true,
    order,
    tx: tx.hash,
    currency: tx.currency,
    txHex: /^[A-Za-z0-9+/_-]{43}=?$/.test(tx.hash) ? Buffer.from(tx.hash, 'base64').toString('hex') : tx.hash,
    key,
    download: `/api/download?key=${encodeURIComponent(key)}`,
    file: PACKAGE_FILE,
  });
});
