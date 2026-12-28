# dmtx-hard

Robust DataMatrix scanning for damaged German vehicle-registration seals
(`Sicherheitsfahrrandkennzeichen`). Browser-first TypeScript library.

## Why

Stock decoders (zxing, libdmtx) fail on scratched/peeled seals because the
finder pattern is destroyed before Reed-Solomon ever runs. This library adds:

1. **Hypothesis ladder** — seal crops × colour channels × binarizations ×
   scales × mirror, each fed to `zxing-wasm` (stage A).
2. **Grid rescue + own ECC200 decoder** — when localization fails, the symbol
   grid is found by brute-force alignment search, the border is rebuilt from
   spec, and a from-scratch ECC200 decoder with **erasure support** recovers
   codes beyond stock RS capacity (stage B).

The ECC200 implementation (placement, RS params `prim=0x12d fcr=1`, ASCII/C40/
EDIFACT text, randomized padding) is verified bit-exact against zxing-generated
reference symbols.

## Usage

```ts
import { scanBlob, scanImageData } from './src/index.ts';

const hits = await scanBlob(file);          // File/Blob from camera or input
// hits: [{ text: 'W9510AO6', source: 'zxing' | 'rescue', recipe?, score? }]
```

Runs in the browser (WASM decoder + pure-TS image ops) and under Node for
testing.

The default scan checks the small yellow sticker crop and the grayscale frame
first. If neither finds the three-character shield, grid rescue gets up to
2.5 seconds before the remaining ZXing variants. An interrupted rescue crop
resumes at the next grid row with the remaining budget. The two ZXing passes share 15 seconds
and the two rescue passes share 60 seconds by default.

For photos at least 1600 pixels on both sides, the default search uses
native sticker and density crops. ZXing tries raw, Otsu and adaptive (61 px)
variants on the density crops. It skips wider crops and enlargement.
Use `exhaustiveZXing: true` to restore all variants within the same time
budget. This can help with very small codes. Smaller images, scans without
rescue and first-only scans already use the full search.

Use `rescue: false` to skip grid search. With `firstOnly: true`, the scanner
tries the original ZXing order before rescue and can stop on the longer code.

## Tests

Run `npm test` with Node 22.18+ for the generated seal tests.
Use `node test/runtime.mjs` to time full scans and isolated rescue on generated inputs.
Add `--miss` to include the slower noise case.

`test/corpus.mjs` expects photos in `/tmp/dmtx/corpus` (not committed —
they contain private vehicle data). Place PNG/JPG photos of seals there and
run:

```sh
node test/corpus.mjs --rescue
```

Build: `npm run build` (bundle) · Demo: `npm run demo` → http://localhost:8734/demo · Benchmark: `npm run bench`

Current status: see docs/results.md.
