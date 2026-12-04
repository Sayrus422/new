# SensorPrint

**Find out which camera took a photo.**

Every image sensor stamps an invisible, unique noise pattern into every picture it takes, a bit like a
fingerprint. SensorPrint reads that pattern (PRNU, photo-response non-uniformity) and matches photos to
the exact camera they came from. It tells apart even two cameras of the same model.

EXIF data can be edited or deleted in seconds. Sensor noise can't, because it's physically part of every pixel.

**Try it free in your browser → https://sensorprint.vercel.app** (no upload, no sign-up)

---

## What it's for

| Who | What they do with it |
| --- | --- |
| 📸 **Photographers** | Prove a stolen photo came from *your* camera, even with EXIF stripped. Attach an evidence report to a DMCA notice. |
| 📰 **Newsrooms & fact-checkers** | Check that a submitted photo really came from the source's phone. |
| ⚖️ **Forensics, legal, insurance** | Link photos to a seized device and catch fraudulent damage photos. Reports include SHA-256 hashes and false-alarm probabilities. |
| 🛒 **Marketplaces & dating apps** | Spot fake listings and catfish profiles: are all photos from one phone, or scraped from many sources? |
| 🏭 **Camera & machine-vision makers** | Verify images come from a registered device and detect camera swaps in the field. |
| 🧑‍💻 **Developers & SaaS** | Embed source-camera identification in your own product. |

## What you get

- **Offline web app.** Drag & drop photos, and everything runs on your device in a Web Worker. Nothing is uploaded.
- **CLI.** `sensorprint enroll | match | compare | report | info`.
- **JavaScript library** with zero dependencies, for Node.js 18+, browsers, Deno and Bun.
  It has its own JPEG decoder that reads the raw luminance plane, plus EXIF (make, model, serial number).
- **HTML evidence reports** with verdicts, PCE scores, false-alarm probabilities and the SHA-256 of every file.
- **Cropped and rotated photos** are supported, and the offset of the crop is reported.

## How it works

1. **Extract the noise.** A wavelet denoiser (Daubechies-4, Mihcak adaptive Wiener filter) separates scene content from the sensor's noise residual.
2. **Estimate the fingerprint.** Maximum-likelihood averaging over 10–50 photos, then removal of artefacts that every camera of that model shares (Bayer CFA pattern, JPEG grid).
3. **Match with PCE.** The peak-to-correlation-energy ratio decides. **PCE ≥ 60 means a match**, with the false-alarm probability computed for each photo.

The method is the established one from digital-forensics research (Lukáš, Fridrich & Goljan, IEEE TIFS 2006),
implemented from scratch in plain JavaScript.

## Quick look

```bash
# Fingerprint a camera from a folder of its original photos
sensorprint enroll ./my-camera -o studio.spf --label "Studio A7"

# Was this photo taken by that camera?
sensorprint match studio.spf stolen.jpg other.jpg
# photo         PCE  verdict   false-alarm
# stolen.jpg   2914  MATCH     <1e-300
# other.jpg     1.7  no match  0.096

# Self-contained HTML evidence report
sensorprint report studio.spf ./evidence -o report.html --case "DMCA-2026-014"
```

```js
import { FingerprintBuilder, matchPhoto, loadPhoto } from 'sensorprint';

const b = new FingerprintBuilder({ maxSize: 1024 });
for (const f of files) b.add(loadPhoto(f));
const fp = b.finish({ label: 'Studio A7' });

matchPhoto(fp, loadPhoto('stolen.jpg'));
// → { verdict: 'match', pce: 2914.2, falseAlarm: 0, offset: { dx: 0, dy: 0 } }
```

## Pricing

One-time payment in **TON** with 12 months of updates included. The license key and download arrive automatically once the payment confirms on-chain.

| Plan | Price | For |
| --- | --- | --- |
| Personal | **$79** | Photographers & creators: offline app, CLI, reports, 1 user |
| Pro | **$249** | Studios, newsrooms, investigators: up to 5 users, commercial & casework use, full library |
| Business | **$990** | SaaS, marketplaces, OEMs: up to 100 users, embed in your product |

**Buy → https://sensorprint.vercel.app/#pricing**

## Getting reliable results

- Use **original files** at full resolution. Messenger re-compression (WhatsApp, Telegram) and resizing destroy the pattern.
- To build a fingerprint, use **10–50 bright, smooth photos** (sky, walls, paper).
- Results are statistical evidence, so they should be interpreted by a person.

Full documentation: [`sensorprint/README.md`](sensorprint/README.md) · License: [`sensorprint/LICENSE.md`](sensorprint/LICENSE.md)

---

## Also in this repository: Keysmith

**Offline, tamper-proof license keys for indie software.** Ed25519-signed keys that verify in Node.js, browsers,
Electron, Deno and Bun, with no license server and zero dependencies. SensorPrint licenses are issued with Keysmith.

→ https://keysmith-store.vercel.app · Documentation: [`KEYSMITH.md`](KEYSMITH.md)

## Repository layout

| Path | Contents |
| --- | --- |
| `sensorprint/` | SensorPrint: library (`src/`), CLI (`bin/`), offline app (`app/`), store site (`public/`, `api/`) |
| `src/`, `bin/`, `types/`, `api/`, `public/` | Keysmith: library, CLI, types and store site |
