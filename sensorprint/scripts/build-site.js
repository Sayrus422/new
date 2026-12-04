// Build step for the Vercel site: copy the browser-safe library and the tool UI into public/.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const copy = (from, to, files) => {
  fs.mkdirSync(path.join(root, to), { recursive: true });
  for (const f of files) fs.copyFileSync(path.join(root, from, f), path.join(root, to, f));
};
copy('src', 'public/src', ['index.js', 'image.js', 'wavelet.js', 'fft.js', 'prnu.js', 'jpeg.js', 'format.js']);
copy('app', 'public/app', ['tool.js', 'worker.js']);
if (!fs.readdirSync(path.join(root, 'downloads')).some((f) => f.endsWith('.tgz'))) {
  throw new Error('downloads/ has no package — run "npm run pack:store"');
}
console.log('✔ public/src + public/app ready');
