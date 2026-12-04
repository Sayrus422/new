# Keysmith

**Offline, tamper-proof license keys for indie software.**
Issue Ed25519-signed keys from a CLI, a webhook or your own code, and verify them
in your app with **no license server, no monthly fee and no phone-home**.

```
KS1.eyJlbSI6Iml2YW5AZXhhbXBsZS5jb20iLCJleHAiOjE4Mjc5MjA1NzgsImYiOlsicHJvIl0s….w_I6zfcid6_kWwAMklhy-OfccstUMQHUlQ7b0z2C-HeKoc6qOcsodSV_fj1fpN9XxLKSiLcuNUHi9cyx7vLYAg
```

- **0 dependencies.** About 1,200 lines of readable code that you can audit in an afternoon.
- **Runs everywhere.** Node 18+, browsers, Electron, Tauri webviews, Deno, Bun and Cloudflare Workers.
  It uses native WebCrypto Ed25519 when available and falls back to a built-in pure-JS verifier (with its own SHA-512).
- **Can't be forged.** Customers can read a key but can't change it. Editing one byte breaks the signature.
- **Real licensing features:** expiry, trials, feature flags with wildcards, seats, machine locking (node-lock),
  activation dates, grace periods, clock-rollback detection, key rotation and **signed revocation lists**.
- **Built for selling.** It has a webhook server for Lemon Squeezy, Gumroad and Stripe, batch issuing from CSV and a license ledger.
- **TypeScript types** included.

---

## Quick start

```bash
npx keysmith init                       # creates .keysmith/{private,public}.key
npx keysmith issue --product my-app --to "Ivan Petrov" --email ivan@example.com \
                   --expires 1y --features pro,export:*
```

In your app, ship only the **public** key:

```js
import { verifyLicense } from 'keysmith/verify'; // browser-safe entry

const PUBLIC_KEY = 'h0dYw1ZJY6fnzIn0wN3bCgajlMH_GacfQFF2tX_WJOg';

const { valid, reason, license, inGrace } = await verifyLicense(userInput, {
  publicKey: PUBLIC_KEY,
  product: 'my-app',
  gracePeriod: '7d',
});

if (valid && license.has('export:pdf')) enablePdfExport();
else if (reason === 'EXPIRED') showRenewDialog(license.expiresAt);
```

You can also run the interactive playground: `npm run demo`, then open http://localhost:3000.

---

## Issuing keys

### From code

```js
import { generateKeyPair, issueLicense } from 'keysmith';

const { publicKey, privateKey } = generateKeyPair();

const key = issueLicense({
  privateKey,
  product: 'my-app',
  licensee: 'Acme Studio LLC',
  email: 'billing@acme.studio',
  expiresIn: '1y',            // or expiresAt: new Date('2027-12-31')
  features: ['pro', 'export:*'],
  seats: 5,
  machines: [fingerprint],    // optional: lock the key to specific machines
  trial: false,
  data: { orderId: 1042 },    // any JSON, signed with the key
});
```

### From the CLI

| Command | What it does |
|---|---|
| `keysmith init` | Generates the signing key pair. The private key file gets `chmod 600` and a `.gitignore`. |
| `keysmith issue --product app [--to --email --expires --features --seats --machine --trial --data --count --armor --json]` | Issues one or more keys |
| `keysmith verify <key\|@file\|->` | Checks the signature and policy. Exit code 0 = valid, 1 = invalid |
| `keysmith inspect <key>` | Decodes a key without verifying it (useful for support) |
| `keysmith revoke <id…> [--undo]` | Updates `.keysmith/revocations.txt`, a signed revocation list |
| `keysmith list [--search text]` | Shows the ledger of every key you have issued |
| `keysmith batch --csv orders.csv --product app --out keys.csv` | Issues a key for every row of a store export |
| `keysmith serve --product app --secret …` | Runs a webhook that mints keys on purchase |
| `keysmith fingerprint --product app` | Prints this machine's fingerprint, for node-locking |

In CI, set `KEYSMITH_PRIVATE_KEY` instead of keeping a key file.

### Selling automatically (webhook)

```bash
keysmith serve --product my-app --features pro --expires 1y --secret "$WEBHOOK_SECRET" --port 8787
```

- **Lemon Squeezy / generic:** HMAC-SHA256 of the body, sent in the `X-Signature` header.
- **Gumroad:** use a secret URL: `--token abc` → `https://you.example.com/webhook?token=abc`.
- **Stripe-style payloads** are parsed too. Protect the endpoint with `--token`.
- Replays of the same order id return the same key, so the webhook is idempotent.
  Every key is written to `.keysmith/issued.jsonl`.

The response is `{ "id": "7KQ2-M9XD-PA3V", "key": "KS1.…" }`. Send the key to the customer by e-mail from your store's automation.

---

## Verifying keys

```ts
verifyLicense(key, options): Promise<VerifyResult>
verifyLicenseSync(key, options): VerifyResult   // pure JS, no await
```

| Option | Meaning |
|---|---|
| `publicKey` / `publicKeys` | Your public key, or several keys during rotation. The right one is picked by key id. |
| `product` | Rejects keys issued for another product |
| `machineId` | Required when the key is node-locked |
| `gracePeriod` | Keeps expired keys working for a while: `"7d"`. The result then has `inGrace: true` |
| `lastSeen` | When the app last ran. If the clock is now earlier, the result is `CLOCK_ROLLBACK` |
| `clockTolerance` | Allowed clock skew. Default is `300` seconds |
| `revocationList` | Signed list from `keysmith revoke`. A forged list throws an error (fails closed) |
| `revokedIds` | Extra ids to reject |
| `requireFeatures` | Fails with `MISSING_FEATURE` and reports which features are `missing` |
| `now` | Overrides the current time (useful in tests) |

`reason` is one of: `MALFORMED`, `UNKNOWN_KEY`, `BAD_SIGNATURE`, `WRONG_PRODUCT`,
`NOT_YET_VALID`, `CLOCK_ROLLBACK`, `EXPIRED`, `MACHINE_MISMATCH`, `REVOKED`, `MISSING_FEATURE`.

When the signature is genuine, `license` is filled in even if the key fails a policy check.
That lets you show messages like "Your license for Acme expired on 3 March".

The `License` object has these fields: `id`, `product`, `licensee`, `email`, `issuedAt`, `notBefore`, `expiresAt`,
`features`, `seats`, `machines`, `trial`, `data`, `keyId`, `perpetual`, `has(feature)` and `daysLeft()`.

Feature wildcards: `"*"` unlocks everything, and `"export:*"` unlocks `export:pdf`, `export:png` and so on.

### Revoking keys (refunds, chargebacks, leaked keys)

```bash
keysmith revoke 7KQ2-M9XD-PA3V
# publish .keysmith/revocations.txt anywhere: GitHub raw, S3, your website
```

```js
const revocationList = await fetch('https://example.com/revocations.txt').then(r => r.text()).catch(() => cachedList);
await verifyLicense(key, { publicKey, revocationList });
```

The list is signed with your private key, so an attacker can't serve an empty one.

---

## Security model, honestly

- Keys **cannot be forged or edited** without your private key. That is the strong guarantee.
- Client-side checks **can be patched out** of any binary by a determined cracker. That is true of every offline licensing system.
  Keysmith is there to keep honest customers honest, make sharing keys traceable (each key is tied to a customer) and give you
  revocation for refunds. If your threat model needs more, combine it with server-side checks for valuable online features.
- Keep `private.key` offline or in a secrets manager. If it leaks, rotate: issue keys with a new key pair and ship both public keys (`publicKeys: [old, new]`).

## Key format

`KS1.<base64url(canonical JSON claims)>.<base64url(Ed25519 signature of "KS1.<payload>")>`

Revocation lists use the `KSR1.` prefix, so a revocation list can never be passed off as a license (domain separation).
Whitespace and `-----BEGIN LICENSE KEY-----` armor are ignored, so mangled copy-paste from e-mails still works.

## Development

```bash
npm test        # 26 tests: crypto checked against OpenSSL and RFC 8032 vectors, policy, CLI, webhook
npm run demo    # playground on :3000
```

## License

Keysmith is commercial software. See [LICENSE.md](LICENSE.md). Personal and open-source use is free.
Selling a closed-source product with it requires a commercial license.
