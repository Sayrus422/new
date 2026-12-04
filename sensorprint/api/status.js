// Health check: is the store configured and can it reach the TON blockchain API?
import { handler, send, env, tonUsdRate } from '../server/store.js';

export default handler('GET', async (req, res) => {
  const wallet = env('TON_WALLET');
  const base = process.env.TONCENTER_URL ?? 'https://toncenter.com/api/v2';
  const headers = process.env.TONCENTER_API_KEY ? { 'X-API-Key': process.env.TONCENTER_API_KEY } : {};
  let blockchain = false, walletState = null, txCount = null;
  try {
    const r = await fetch(`${base}/getTransactions?address=${encodeURIComponent(wallet)}&limit=5`, { headers });
    const data = await r.json();
    blockchain = Boolean(data.ok);
    txCount = Array.isArray(data.result) ? data.result.length : null;
    const s = await (await fetch(`${base}/getAddressState?address=${encodeURIComponent(wallet)}`, { headers })).json();
    walletState = s.result ?? null;
  } catch { /* reported as false */ }
  let rate = null;
  try { rate = await tonUsdRate(); } catch { /* reported as null */ }
  send(res, blockchain && rate ? 200 : 503, { ok: blockchain && Boolean(rate), blockchain, walletState, recentTx: txCount, tonUsd: rate });
});
