// Fixed inputs and default scan budgets. Exclude fixture creation and WASM startup.
import assert from 'node:assert/strict';
import { scanRGBA } from '../src/index.ts';
import { rescueScan } from '../src/rescue.ts';
import { decodeMatrix } from '../src/ecc200.ts';
import { toRGBA } from '../src/image.ts';
import { photo, seal } from './seal.mjs';

async function measure(name, count, run, expected = 'A7Z') {
  await run();
  const times = [];
  for (let i = 0; i < count; i++) {
    const start = performance.now();
    const hits = await run();
    times.push(performance.now() - start);
    assert.deepEqual([...new Set(hits.map(h => h.text))], expected ? [expected] : []);
  }
  times.sort((a, b) => a - b);
  console.log(`${name} (median of ${count})  ${times[count >> 1].toFixed(2)} ms`);
}

const scan = ({ data, width, height }) => () => scanRGBA(data, width, height);
await measure('Intact sticker, 3200×3200', 9, scan(photo(3200, false)));
await measure('Damaged sticker, 448×448', 5, scan(photo(448, true)));

const grid = seal(144, true);
const thresholds = [];
for (let t = 0.3; t <= 0.75; t += 0.05) thresholds.push(t);
await measure('Rescue alone, 144×144', 5, () =>
  rescueScan(grid, async (d, n) => decodeMatrix(d, n, thresholds)?.text ?? null));

if (process.argv.includes('--miss')) {
  let seed = 17;
  const noise = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24;
  const data = Uint8Array.from({ length: 768 * 768 }, noise);
  await measure('Noise, 768×768', 3, scan(toRGBA({ data, width: 768, height: 768 })), null);
}
