# SensorPrint

**Identify the exact camera that took a photo.** SensorPrint extracts the sensor-noise fingerprint
(PRNU, photo-response non-uniformity) that every image sensor leaves in every picture, and matches
photos against it. Pure JavaScript, zero dependencies, runs offline in Node.js and in the browser.

- **Offline web app** (`app/`): drag & drop, nothing is uploaded
- **CLI** (`sensorprint`): enroll, match, compare, HTML evidence reports
- **Library**: embed source-camera identification in your own product

## What's in the package

| Path | What |
| --- | --- |
| `app/index.html` | Offline web app. Serve the package folder with any static server and open `/app/` |
| `bin/sensorprint.js` | Command-line tool |
| `src/index.js` | Browser-safe library (no Node built-ins) |
| `src/node.js` | Node entry: everything above + file loading (JPEG, PNG, PGM/PPM), PNG encoder |

Node.js 18+ is needed for the CLI. The app works in current Chrome, Edge, Firefox and Safari.

## Quick start: web app

```bash
tar xzf sensorprint-1.0.0.tgz && cd package
npx serve .            # or: python3 -m http.server 8080
# open http://localhost:3000/app/  (or :8080/app/)
```

1. Drop 10–50 original photos from one camera → **Download fingerprint (.spf)**.
2. Drop photos to check → each gets a PCE score and a verdict.

## Quick start: CLI

```bash
npm install -g ./sensorprint-1.0.0.tgz

sensorprint enroll ./camera-photos -o studio.spf --label "Studio A7"
sensorprint match studio.spf suspicious.jpg ./downloaded/
sensorprint report studio.spf ./evidence -o report.html --case "DMCA-2026-014"
sensorprint compare studio.spf unknown.spf
sensorprint info photo.jpg            # dimensions + EXIF (make, model, serial number)
```

Options: `--size N` (analysis window, power of two; default up to 1024, 2048 for best accuracy),
`--search` (photo may be cropped), `--rotations` (photo may be rotated), `--threshold T`, `--json`.

Exit code of `match` / `compare`: `0` if at least one match, `1` if none, `2` on errors.

## Library

```js
import { FingerprintBuilder, matchPhoto, loadPhoto, saveFingerprint, loadFingerprint } from 'sensorprint';

const b = new FingerprintBuilder({ maxSize: 1024 });
for (const file of files) b.add(loadPhoto(file));
const fp = b.finish({ label: 'Studio A7' });
saveFingerprint('studio.spf', fp);

const r = matchPhoto(loadFingerprint('studio.spf'), loadPhoto('suspicious.jpg'));
// → { verdict: 'match' | 'inconclusive' | 'no-match', pce, falseAlarm, correlation,
//     offset: { dx, dy }, rotation, native, usable, brightness }
```

In the browser, import `sensorprint/browser` (or `src/index.js`) and decode files with
`decodeJpegLuma(uint8Array, { region })`, or convert canvas pixels with `fromRGBA(data, w, h)`.

### API

| Function | Purpose |
| --- | --- |
| `new FingerprintBuilder({ size?, maxSize?, sigma? })` | `.add(img)` photos one by one, `.finish(meta)` → fingerprint |
| `buildFingerprint(images, opts, meta)` | One-shot version |
| `matchPhoto(fp, img, { search?, rotations? })` | Test a photo against a fingerprint |
| `compareFingerprints(a, b)` | Are two fingerprints from the same sensor? |
| `writeFingerprint(fp)` / `readFingerprint(bytes)` | `.spf` (de)serialisation with checksum |
| `decodeJpegLuma(bytes, { region? })` | Baseline JPEG → luminance plane + EXIF, sensor orientation |
| `readJpegInfo(bytes)` | Dimensions / EXIF / progressive flag without decoding |
| `noiseResidual(img)` | Wavelet (db4) Mihcak noise residual |
| `pce(C, w, h)`, `falseAlarm(pce, n)` | Detection statistics |
| `loadPhoto(path)`, `loadFingerprint(path)`, `saveFingerprint(path, fp)` | Node helpers |

An image is `{ width, height, data: Float32Array }` (luminance, 0..255).

## Getting reliable results

- Use **original files** at full resolution. Resizing, messenger re-compression (WhatsApp, Telegram)
  and heavy editing destroy the pattern.
- For the fingerprint, prefer **bright, smooth, in-focus scenes** (sky, walls, paper), 20–50 photos.
  Avoid very dark or blown-out shots.
- Photos must be in **sensor orientation**. SensorPrint ignores the EXIF rotation flag, so portrait
  photos taken by rotating the camera still match.
- Digital zoom, in-camera cropping or video frames need `--search` (and may still not match).
- **PCE ≥ 60** → match (false-alarm probability shown per photo). 30–60 → inconclusive, add more
  enrollment photos or use a larger `--size`.
- Progressive JPEGs (re-saved by some editors) are decoded by the browser in the web app. The CLI
  needs baseline JPEG, PNG or PGM/PPM.

## Method

1. Noise residual W = I − F(I), with F = 4-level Daubechies-4 wavelet denoising using the
   Mihcak locally adaptive Wiener estimator (windows 3, 5, 7, 9).
2. Fingerprint K = Σ WᵢIᵢ / Σ Iᵢ² (maximum-likelihood estimate), saturated pixels excluded, then
   row/column zero-meaning per Bayer sub-lattice and Wiener filtering in the DFT domain.
3. Detection: circular cross-correlation of the query residual with I·K via FFT, scored by the
   peak-to-correlation-energy ratio (PCE).

References: J. Lukáš, J. Fridrich, M. Goljan, *Digital camera identification from sensor pattern
noise*, IEEE TIFS 2006. M. Chen et al., *Determining image origin and integrity using sensor
noise*, IEEE TIFS 2008. M. Goljan, J. Fridrich, T. Filler, *Large scale test of sensor fingerprint
camera identification*, SPIE 2009.

## License

Commercial. See `LICENSE.md`.
