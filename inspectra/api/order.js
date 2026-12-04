import { handler, send, readJson, createOrder } from '../server/store.js';

export default handler('POST', async (req, res) => {
  const b = await readJson(req);
  send(res, 200, await createOrder({ tier: b.tier, email: b.email, name: b.name }));
});
