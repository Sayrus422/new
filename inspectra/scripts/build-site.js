// Build step for the Vercel site: copy the browser library and the app into public/.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const copyDir = (from, to, filter = () => true) => {
  fs.mkdirSync(path.join(root, to), { recursive: true });
  for (const f of fs.readdirSync(path.join(root, from))) if (filter(f)) fs.copyFileSync(path.join(root, from, f), path.join(root, to, f));
};
copyDir('src', 'public/src', (f) => f.endsWith('.js'));
copyDir('app', 'public/app', (f) => f === 'app.js' || f === 'app.css');
copyDir('guide', 'public/guide', (f) => f.endsWith('.html'));
if (!fs.readdirSync(path.join(root, 'downloads')).some((f) => f.endsWith('.tgz'))) {
  throw new Error('downloads/ has no package — run "npm run pack:store"');
}
console.log('✔ public/src + public/app + public/guide ready');
