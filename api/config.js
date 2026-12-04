import { handler, send, sellerPublicKey, tonUsdRate, tonCents, TIERS, env, PRODUCT, VERSION } from '../server/store.js';
import { USDT_MASTER } from '../server/usdt.js';
import { derivePublicKey } from '../src/index.js';

export default handler('GET', async (req, res) => {
  let rate = null;
  try { rate = await tonUsdRate(); } catch { /* shown as USD only */ }
  const tiers = Object.fromEntries(
    Object.entries(TIERS).map(([id, t]) => [id, { ...t, ton: rate ? tonCents(t.usd, rate) / 100 : null }]),
  );
  send(res, 200, {
    product: PRODUCT,
    version: VERSION,
    wallet: env('TON_WALLET'),
    sellerPublicKey: sellerPublicKey(),
    demoPublicKey: derivePublicKey(env('KEYSMITH_DEMO_PRIVATE_KEY')),
    tonUsd: rate,
    usdt: { master: USDT_MASTER, decimals: 6 },
    tiers,
  });
});
