import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/keysmith.js', import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keysmith-'));
const run = (...args) => execFileSync(process.execPath, [BIN, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
const runStatus = (...args) => {
  try { run(...args); return 0; } catch (e) { return e.status; }
};

test('init → issue → verify → revoke → list', () => {
  assert.match(run('init'), /Key pair created/);
  assert.equal((fs.statSync(path.join(dir, '.keysmith/private.key')).mode & 0o777).toString(8), '600');
  assert.equal(runStatus('init'), 2, 'refuses to overwrite keys');

  const key = run('issue', '--product', 'app', '--to', 'Ivan', '--expires', '1y', '--features', 'pro').trim();
  assert.match(key, /^KS1\./);
  assert.match(run('verify', key, '--product', 'app'), /VALID/);
  assert.equal(runStatus('verify', key, '--product', 'nope'), 1);

  const id = JSON.parse(run('inspect', key, '--json')).id;
  run('revoke', id);
  assert.equal(runStatus('verify', key), 1);
  run('revoke', id, '--undo');
  assert.equal(runStatus('verify', key), 0);

  assert.match(run('list'), new RegExp(id));
  const many = JSON.parse(run('issue', '--product', 'app', '--count', '3', '--json'));
  assert.equal(many.length, 3);
});

test('batch from CSV', () => {
  fs.writeFileSync(path.join(dir, 'orders.csv'), 'name,email,order\n"Doe, Jane",jane@x.io,1\nBob,bob@x.io,2\n');
  run('batch', '--csv', 'orders.csv', '--product', 'app', '--out', 'out.csv');
  const lines = fs.readFileSync(path.join(dir, 'out.csv'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /license_id,license_key$/);
  assert.match(lines[1], /^"Doe, Jane",jane@x\.io,1,.{14},KS1\./);
});

test('webhook server issues keys, checks HMAC, is idempotent', async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const proc = spawn(process.execPath, [BIN, 'serve', '--product', 'app', '--secret', 's3cret', '--port', String(port), '--host', '127.0.0.1'], { cwd: dir, env: { ...process.env, NO_COLOR: '1' } });
  try {
    await new Promise((resolve, reject) => {
      proc.stdout.on('data', (d) => d.toString().includes('listening') && resolve());
      proc.on('exit', reject);
    });
    const body = JSON.stringify({ meta: { event_name: 'order_created' }, data: { id: 42, attributes: { user_email: 'a@b.c', user_name: 'Ann' } } });
    const sig = crypto.createHmac('sha256', 's3cret').update(body).digest('hex');
    const post = (s) => fetch(`http://127.0.0.1:${port}/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-signature': s }, body });

    assert.equal((await post('deadbeef')).status, 401);
    const r1 = await (await post(sig)).json();
    assert.match(r1.key, /^KS1\./);
    const r2 = await (await post(sig)).json();
    assert.equal(r2.duplicate, true);
    assert.equal(r2.key, r1.key);
    assert.match(run('verify', r1.key), /Ann/);
  } finally {
    proc.kill();
  }
});
