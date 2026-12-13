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

The rescue decoder supports single-region square symbols from 10×10 to
26×26 and targets short ASCII codes. Other text modes have partial support.

## Usage

```ts
import { scanBlob, scanImageData } from './src/index.ts';

const hits = await scanBlob(file);          // File/Blob from camera or input
// hits: [{ text: 'W9510AO6', source: 'zxing' | 'rescue', recipe?, score? }]
```

Runs in the browser (WASM decoder + pure-TS image ops) and under Node for
testing.

Stage A can return other DataMatrix payloads. Stage B only proposes
three-character seal codes and requires spare parity for speculative
corrections. Always confirm candidates against the photo.

## Tests

Use Node.js 22.18+ and `npm test` for offline regression tests.

`test/corpus.mjs` expects photos in `/tmp/dmtx/corpus` (not committed —
they contain private vehicle data). Place PNG/JPG photos of seals there and
run:

```sh
npm run corpus   # optional private photos, counts any code
```

Build: `npm run build` (bundle) · Demo: `npm run demo` → http://localhost:8734/demo · Benchmark: `npm run bench`

Current status: see docs/results.md.
