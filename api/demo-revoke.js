// Playground: signs a revocation list for the ids the browser sends (stateless).
import { handler, send, readJson, env } from '../server/store.js';
import { createRevocationList } from '../src/index.js';

export default handler('POST', async (req, res) => {
  const b = await readJson(req);
  const ids = (Array.isArray(b.ids) ? b.ids : []).slice(0, 100).map((id) => String(id).slice(0, 32));
  send(res, 200, { revocationList: createRevocationList({ privateKey: env('KEYSMITH_DEMO_PRIVATE_KEY'), ids }) });
});
