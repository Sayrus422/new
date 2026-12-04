#!/usr/bin/env node
// Keysmith CLI — issue, verify and revoke offline license keys.

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import {
  armor,
  createRevocationList,
  derivePublicKey,
  generateKeyPair,
  inspectLicense,
  issueLicense,
  machineFingerprint,
  verifyLicense,
} from '../src/index.js';

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version;
const c = process.stdout.isTTY && !process.env.NO_COLOR
  ? { g: (s) => `\x1b[32m${s}\x1b[0m`, r: (s) => `\x1b[31m${s}\x1b[0m`, y: (s) => `\x1b[33m${s}\x1b[0m`, d: (s) => `\x1b[2m${s}\x1b[0m`, b: (s) => `\x1b[1m${s}\x1b[0m` }
  : { g: String, r: String, y: String, d: String, b: String };

// ---------------------------------------------------------------------------
// tiny argv parser
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { positional.push(...argv.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq !== -1) { flags[a.slice(2, eq)] = a.slice(eq + 1); continue; }
      const name = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { flags[name] = next; i++; } else flags[name] = true;
    } else positional.push(a);
  }
  return { flags, positional };
}

const list = (v) => (v == null || v === true ? undefined : String(v).split(',').map((s) => s.trim()).filter(Boolean));

class CliError extends Error {}
const die = (msg) => { throw new CliError(msg); };

// ---------------------------------------------------------------------------
// key store (.keysmith/)
// ---------------------------------------------------------------------------
function storeDir(flags) {
  return path.resolve(flags.dir ?? process.env.KEYSMITH_DIR ?? '.keysmith');
}

function loadPrivateKey(flags) {
  if (process.env.KEYSMITH_PRIVATE_KEY) return process.env.KEYSMITH_PRIVATE_KEY.trim();
  const file = path.join(storeDir(flags), 'private.key');
  if (!fs.existsSync(file)) die(`No private key found at ${file}. Run "keysmith init" or set KEYSMITH_PRIVATE_KEY.`);
  return fs.readFileSync(file, 'utf8').trim();
}

function loadPublicKeys(flags) {
  if (flags['public-key']) return list(flags['public-key']);
  if (process.env.KEYSMITH_PUBLIC_KEY) return list(process.env.KEYSMITH_PUBLIC_KEY);
  const file = path.join(storeDir(flags), 'public.key');
  if (fs.existsSync(file)) return [fs.readFileSync(file, 'utf8').trim()];
  if (process.env.KEYSMITH_PRIVATE_KEY) return [derivePublicKey(process.env.KEYSMITH_PRIVATE_KEY.trim())];
  die('No public key. Pass --public-key, set KEYSMITH_PUBLIC_KEY or run "keysmith init".');
}

function ledgerAppend(flags, key, extra = {}) {
  if (flags['no-ledger']) return;
  const dir = storeDir(flags);
  if (!fs.existsSync(dir)) return;
  const lic = inspectLicense(key);
  const entry = {
    id: lic.id,
    product: lic.product,
    licensee: lic.licensee,
    email: lic.email,
    issuedAt: lic.issuedAt?.toISOString(),
    expiresAt: lic.expiresAt?.toISOString() ?? null,
    features: lic.features,
    ...extra,
    key,
  };
  fs.appendFileSync(path.join(dir, 'issued.jsonl'), JSON.stringify(entry) + '\n');
}

function readLedger(flags) {
  const file = path.join(storeDir(flags), 'issued.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

function readKeyArg(arg) {
  if (arg === undefined || arg === '-') return fs.readFileSync(0, 'utf8');
  if (arg.startsWith('@')) return fs.readFileSync(arg.slice(1), 'utf8');
  return arg;
}

function issueOptionsFromFlags(flags, privateKey) {
  if (!flags.product || flags.product === true) die('--product is required');
  let data;
  if (flags.data) {
    try { data = JSON.parse(flags.data); } catch { die('--data must be valid JSON'); }
  }
  return {
    privateKey,
    product: flags.product,
    licensee: typeof flags.to === 'string' ? flags.to : undefined,
    email: typeof flags.email === 'string' ? flags.email : undefined,
    expiresIn: typeof flags.expires === 'string' ? flags.expires : undefined,
    expiresAt: typeof flags['expires-at'] === 'string' ? new Date(flags['expires-at']) : undefined,
    notBefore: typeof flags['not-before'] === 'string' ? new Date(flags['not-before']) : undefined,
    features: list(flags.features),
    seats: flags.seats ? Number(flags.seats) : undefined,
    machines: list(flags.machine),
    trial: Boolean(flags.trial),
    data,
  };
}

// ---------------------------------------------------------------------------
// commands
// ---------------------------------------------------------------------------
const commands = {
  init(flags) {
    const dir = storeDir(flags);
    const privFile = path.join(dir, 'private.key');
    if (fs.existsSync(privFile) && !flags.force) die(`${privFile} already exists. Use --force to overwrite (this invalidates all issued keys!).`);
    fs.mkdirSync(dir, { recursive: true });
    const { publicKey, privateKey, keyId } = generateKeyPair();
    fs.writeFileSync(privFile, privateKey + '\n', { mode: 0o600 });
    fs.writeFileSync(path.join(dir, 'public.key'), publicKey + '\n');
    fs.writeFileSync(path.join(dir, '.gitignore'), 'private.key\nissued.jsonl\nrevoked.json\n');
    console.log(c.g('✔ Key pair created') + c.d(` (key id ${keyId})`));
    console.log(`  private: ${privFile} ${c.y('← keep secret, back it up')}`);
    console.log(`  public:  ${path.join(dir, 'public.key')}`);
    console.log(`\nEmbed this public key in your app:\n\n  ${c.b(publicKey)}\n`);
  },

  issue(flags) {
    const privateKey = loadPrivateKey(flags);
    const opts = issueOptionsFromFlags(flags, privateKey);
    const count = flags.count ? Math.max(1, Number(flags.count)) : 1;
    const keys = [];
    for (let i = 0; i < count; i++) {
      const key = issueLicense(opts);
      ledgerAppend(flags, key);
      keys.push(key);
    }
    if (flags.json) {
      console.log(JSON.stringify(keys.map((k) => ({ id: inspectLicense(k).id, key: k })), null, 2));
      return;
    }
    for (const key of keys) console.log(flags.armor ? armor(key) : key);
  },

  async verify(flags, [arg]) {
    const key = readKeyArg(arg);
    const revFile = path.join(storeDir(flags), 'revocations.txt');
    const revocationList = flags.revocations
      ? fs.readFileSync(flags.revocations, 'utf8')
      : fs.existsSync(revFile) ? fs.readFileSync(revFile, 'utf8') : undefined;
    const res = await verifyLicense(key, {
      publicKeys: loadPublicKeys(flags),
      product: typeof flags.product === 'string' ? flags.product : undefined,
      machineId: typeof flags.machine === 'string' ? flags.machine : undefined,
      gracePeriod: typeof flags.grace === 'string' ? flags.grace : undefined,
      requireFeatures: list(flags.require),
      revocationList,
    });
    if (flags.json) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(res.valid ? c.g(`✔ VALID${res.inGrace ? ' (grace period)' : ''}`) : c.r(`✘ INVALID: ${res.reason}`));
      if (res.license) printLicense(res.license);
    }
    process.exitCode = res.valid ? 0 : 1;
  },

  inspect(flags, [arg]) {
    const lic = inspectLicense(readKeyArg(arg));
    if (!lic) die('Not a Keysmith license key');
    if (flags.json) console.log(JSON.stringify(lic, null, 2));
    else {
      console.log(c.y('⚠ Decoded only — signature NOT verified'));
      printLicense(lic);
    }
  },

  revoke(flags, ids) {
    const dir = storeDir(flags);
    const file = path.join(dir, 'revoked.json');
    const current = new Set(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : []);
    if (flags.undo) ids.forEach((id) => current.delete(id));
    else ids.forEach((id) => current.add(id));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify([...current].sort(), null, 2) + '\n');
    const signed = createRevocationList({ privateKey: loadPrivateKey(flags), ids: [...current] });
    const out = flags.out ?? path.join(dir, 'revocations.txt');
    fs.writeFileSync(out, signed + '\n');
    console.error(c.g(`✔ ${current.size} revoked id(s). Signed list written to ${out}`));
    console.error(c.d('  Publish this file (CDN / GitHub raw / S3) and pass it to verifyLicense({ revocationList }).'));
  },

  fingerprint(flags) {
    console.log(machineFingerprint(typeof flags.product === 'string' ? flags.product : ''));
  },

  list(flags) {
    const rows = readLedger(flags);
    const q = typeof flags.search === 'string' ? flags.search.toLowerCase() : null;
    const filtered = q ? rows.filter((r) => JSON.stringify(r).toLowerCase().includes(q)) : rows;
    if (flags.json) return console.log(JSON.stringify(filtered, null, 2));
    if (!filtered.length) return console.log(c.d('No licenses in ledger.'));
    for (const r of filtered) {
      console.log(`${c.b(r.id)}  ${r.product}  ${r.licensee ?? ''} ${r.email ? `<${r.email}>` : ''}  ${c.d(r.expiresAt ? 'exp ' + r.expiresAt.slice(0, 10) : 'perpetual')}`);
    }
    console.log(c.d(`\n${filtered.length} license(s)`));
  },

  batch(flags) {
    if (!flags.csv) die('--csv <file> is required');
    const privateKey = loadPrivateKey(flags);
    const base = issueOptionsFromFlags(flags, privateKey);
    const rows = parseCsv(fs.readFileSync(flags.csv, 'utf8'));
    if (!rows.length) die('CSV is empty');
    const header = rows[0];
    const col = (name) => header.findIndex((h) => h.trim().toLowerCase() === String(name).toLowerCase());
    const nameIdx = col(flags['name-column'] ?? 'name');
    const emailIdx = col(flags['email-column'] ?? 'email');
    if (emailIdx === -1 && nameIdx === -1) die('CSV needs a "name" or "email" column (see --name-column / --email-column)');
    const out = [[...header, 'license_id', 'license_key']];
    for (const row of rows.slice(1)) {
      if (row.every((v) => !v.trim())) continue;
      const key = issueLicense({
        ...base,
        licensee: nameIdx !== -1 ? row[nameIdx] || undefined : base.licensee,
        email: emailIdx !== -1 ? row[emailIdx] || undefined : base.email,
      });
      ledgerAppend(flags, key, { source: 'batch' });
      out.push([...row, inspectLicense(key).id, key]);
    }
    const csv = out.map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
    if (flags.out) {
      fs.writeFileSync(flags.out, csv);
      console.error(c.g(`✔ Issued ${out.length - 1} license(s) → ${flags.out}`));
    } else process.stdout.write(csv);
  },

  serve(flags) {
    const privateKey = loadPrivateKey(flags);
    const port = Number(flags.port ?? process.env.PORT ?? 8787);
    const host = flags.host ?? '0.0.0.0';
    const secret = flags.secret ?? process.env.KEYSMITH_WEBHOOK_SECRET;
    const token = flags.token ?? process.env.KEYSMITH_WEBHOOK_TOKEN;
    if (!secret && !token) die('Refusing to start an open license mint. Pass --secret (HMAC) or --token (URL token).');
    const base = issueOptionsFromFlags(flags, privateKey);

    const server = http.createServer(async (req, res) => {
      const send = (status, body) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      const url = new URL(req.url, 'http://x');
      if (req.method === 'GET' && url.pathname === '/health') return send(200, { ok: true, version: VERSION });
      if (req.method !== 'POST' || url.pathname !== '/webhook') return send(404, { error: 'not found' });

      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 1_000_000) return send(413, { error: 'payload too large' });
        chunks.push(chunk);
      }
      const raw = Buffer.concat(chunks);

      if (secret) {
        const sig = String(req.headers['x-signature'] ?? req.headers['x-keysmith-signature'] ?? '');
        const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
        if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
          return send(401, { error: 'bad signature' });
        }
      }
      if (token) {
        const given = url.searchParams.get('token') ?? '';
        if (given.length !== token.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(token))) {
          return send(401, { error: 'bad token' });
        }
      }

      let order;
      try { order = extractOrder(raw, req.headers['content-type'] ?? ''); } catch (e) { return send(400, { error: e.message }); }

      if (order.orderId) {
        const existing = readLedger(flags).find((r) => r.orderId === order.orderId);
        if (existing) return send(200, { id: existing.id, key: existing.key, duplicate: true });
      }
      const key = issueLicense({ ...base, licensee: order.name ?? base.licensee, email: order.email ?? base.email });
      ledgerAppend(flags, key, { source: order.source, orderId: order.orderId });
      const id = inspectLicense(key).id;
      console.log(`${new Date().toISOString()} issued ${id} for ${order.email ?? order.name ?? 'unknown'} (${order.source})`);
      send(200, { id, key });
    });
    server.listen(port, host, () => {
      console.log(c.g(`✔ Keysmith webhook listening on http://${host}:${port}/webhook`) + c.d(` (product ${base.product})`));
    });
  },

  help() {
    console.log(`${c.b('keysmith')} v${VERSION} — offline license keys for indie software

${c.b('Usage')}
  keysmith init [--force]                       create signing key pair in ./.keysmith
  keysmith issue --product <id> [options]       issue a license key
  keysmith verify <key|@file|-> [--product]     verify signature + policy
  keysmith inspect <key|@file|->                decode without verifying
  keysmith revoke <id...> [--undo]              update signed revocation list
  keysmith list [--search text]                 show issued licenses (ledger)
  keysmith batch --csv orders.csv --product <id>  issue keys for every row
  keysmith serve --product <id> --secret <s>    webhook server (Lemon Squeezy, Gumroad, Paddle…)
  keysmith fingerprint [--product <id>]         print this machine's fingerprint

${c.b('Issue options')}
  --to <name>           licensee           --email <addr>     customer e-mail
  --expires <dur>       30d, 6mo, 1y       --expires-at <date> absolute expiry
  --features a,b,c      feature flags      --seats <n>        seat count
  --machine <fp,...>    node-lock          --trial            mark as trial
  --data '<json>'       extra signed data  --count <n>        issue n keys
  --armor               pretty block       --json             JSON output

${c.b('Environment')}
  KEYSMITH_PRIVATE_KEY, KEYSMITH_PUBLIC_KEY, KEYSMITH_DIR, KEYSMITH_WEBHOOK_SECRET
`);
  },
};

function printLicense(lic) {
  const row = (k, v) => console.log(`  ${c.d(k.padEnd(10))} ${v}`);
  row('id', lic.id);
  row('product', lic.product);
  if (lic.licensee) row('licensee', lic.licensee);
  if (lic.email) row('email', lic.email);
  row('issued', lic.issuedAt?.toISOString());
  row('expires', lic.expiresAt ? `${lic.expiresAt.toISOString()} (${lic.daysLeft()} days left)` : 'never');
  if (lic.features.length) row('features', lic.features.join(', '));
  if (lic.seats !== 1) row('seats', lic.seats);
  if (lic.machines.length) row('machines', lic.machines.join(', '));
  if (lic.trial) row('trial', 'yes');
  if (Object.keys(lic.data).length) row('data', JSON.stringify(lic.data));
}

/** Pull customer info out of common store webhooks. */
function extractOrder(raw, contentType) {
  const text = raw.toString('utf8');
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const p = new URLSearchParams(text); // Gumroad ping
    return {
      source: 'gumroad',
      email: p.get('email') ?? undefined,
      name: p.get('full_name') ?? p.get('purchaser_name') ?? undefined,
      orderId: p.get('sale_id') ?? p.get('order_number') ?? undefined,
    };
  }
  let body;
  try { body = JSON.parse(text); } catch { throw new Error('body must be JSON or form-encoded'); }
  const a = body?.data?.attributes;
  if (a && body.meta?.event_name) {
    // Lemon Squeezy
    return { source: 'lemonsqueezy', email: a.user_email, name: a.user_name, orderId: String(body.data.id ?? '') || undefined };
  }
  const obj = body?.data?.object;
  if (obj && body.type) {
    // Stripe-style payload (verify upstream or via --token)
    const d = obj.customer_details ?? {};
    return { source: 'stripe', email: d.email ?? obj.customer_email, name: d.name, orderId: obj.id };
  }
  return { source: 'generic', email: body.email, name: body.name, orderId: body.orderId ?? body.order_id };
}

function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const csvCell = (v) => (/[",\n\r]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

// ---------------------------------------------------------------------------
const [cmd = 'help', ...rest] = process.argv.slice(2);
const { flags, positional } = parseArgs(rest);
if (cmd === '--version' || cmd === '-v') console.log(VERSION);
else if (!commands[cmd] || cmd === '--help' || cmd === '-h') commands.help();
else {
  try {
    await commands[cmd](flags, positional);
  } catch (err) {
    if (err instanceof CliError) {
      console.error(c.r('✘ ' + err.message));
      process.exitCode = 2;
    } else throw err;
  }
}
