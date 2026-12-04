// How a paid desktop / CLI app gates features with Keysmith.
// Usage: node examples/node-app.js "<license key>"   (vendor key in .keysmith/public.key)

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { verifyLicense, machineFingerprint } from '../src/index.js';

// In a real app this constant is hard-coded at build time.
const PUBLIC_KEY = process.env.KEYSMITH_PUBLIC_KEY ?? fs.readFileSync('.keysmith/public.key', 'utf8').trim();
const PRODUCT = 'my-app';
const stateFile = path.join(os.homedir(), '.my-app-state.json');

const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {};
const key = process.argv[2] ?? state.licenseKey;

if (!key) {
  console.log('Free edition. Buy a license at https://example.com/buy');
  process.exit(0);
}

const result = await verifyLicense(key, {
  publicKey: PUBLIC_KEY,
  product: PRODUCT,
  machineId: machineFingerprint(PRODUCT), // only enforced for node-locked keys
  lastSeen: state.lastSeen, // detects users winding the clock back
  gracePeriod: '7d', // don't lock out paying users the minute a renewal is late
});

if (!result.valid) {
  const messages = {
    EXPIRED: `Your license expired on ${result.license?.expiresAt?.toDateString()}. Renew at https://example.com/renew`,
    REVOKED: 'This license has been revoked. Contact support.',
    MACHINE_MISMATCH: 'This license is bound to another computer.',
    CLOCK_ROLLBACK: 'Your system clock looks wrong. Please fix the date and try again.',
  };
  console.error(messages[result.reason] ?? `Invalid license (${result.reason}).`);
  process.exit(1);
}

const lic = result.license;
fs.writeFileSync(stateFile, JSON.stringify({ licenseKey: key, lastSeen: Date.now() }));

console.log(`Licensed to ${lic.licensee ?? lic.email ?? 'you'} — thank you!`);
if (result.inGrace) console.warn('⚠ Your license has expired — please renew within 7 days.');
if (lic.trial) console.log(`Trial: ${lic.daysLeft()} days left.`);
console.log('PDF export:', lic.has('export:pdf') ? 'enabled' : 'upgrade to Pro');
console.log('Team sync: ', lic.has('team') ? `enabled for ${lic.seats} seats` : 'upgrade to Team');
