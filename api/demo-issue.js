// Playground: issues throw-away demo keys signed with a separate DEMO key.
import { handler, send, readJson, env, HttpError } from '../server/store.js';
import { issueLicense } from '../src/index.js';

export default handler('POST', async (req, res) => {
  const b = await readJson(req);
  try {
    const key = issueLicense({
      privateKey: env('KEYSMITH_DEMO_PRIVATE_KEY'),
      product: String(b.product || 'demo-app').slice(0, 64),
      licensee: b.licensee ? String(b.licensee).slice(0, 100) : undefined,
      email: b.email ? String(b.email).slice(0, 100) : undefined,
      expiresIn: ['14d', '30d', '1y'].includes(b.expiresIn) ? b.expiresIn : undefined,
      features: Array.isArray(b.features) ? b.features.slice(0, 20).map((f) => String(f).slice(0, 40)) : undefined,
      seats: b.seats ? Math.max(1, Math.min(10000, Number(b.seats) || 1)) : undefined,
      trial: Boolean(b.trial),
      data: { demo: true },
    });
    send(res, 200, { key });
  } catch (e) {
    throw new HttpError(400, e.message);
  }
});
