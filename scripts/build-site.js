// Build step for the Vercel store: copy the browser-safe verifier into public/lib.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'public', 'lib');
fs.mkdirSync(out, { recursive: true });
for (const f of ['verify.js', 'encoding.js', 'ed25519.js', 'sha512.js']) {
  fs.copyFileSync(path.join(root, 'src', f), path.join(out, f));
}
if (!fs.existsSync(path.join(root, 'downloads'))) throw new Error('downloads/ missing — run "npm run pack:store"');
console.log('✔ public/lib ready');
