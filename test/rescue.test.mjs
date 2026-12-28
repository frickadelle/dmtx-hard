import assert from 'node:assert/strict';
import test from 'node:test';
import { ORIENTS, alignmentScore, bestBorder, createGridSearch, sampleMu } from '../src/rescue.ts';
import { seal } from './seal.mjs';

test('edge sums match the best of eight explicit rotations and reflections', () => {
  let seed = 42;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let n = 10; n <= 28; n += 2) {
    for (let k = 0; k < 48; k++) {
      const d = Float32Array.from({ length: n * n }, () => k % 2 ? random() : Math.round(random()));
      const reference = Math.max(...ORIENTS.map(orient => alignmentScore(orient({ d, n }))));
      assert.ok(Math.abs(bestBorder(d, n) - reference) < 1e-12);
    }
  }
});

test('rotated corners outside the sampler bounds are rejected', () => {
  const g = seal(84, true);
  assert.ok(sampleMu(g, 37, 37, 8, 10, 0));
  for (const angle of [-12, 12]) assert.equal(sampleMu(g, 37, 37, 8, 10, angle), null);
});

test('pausing a crop preserves ranks and samples without revisiting completed rows', async t => {
  const crop = seal(144, true);
  let checks = 0;
  t.mock.method(Date, 'now', () => ++checks);
  async function run(pause) {
    const search = createGridSearch(crop);
    checks = 0;
    if (pause) assert.equal(search.advance(100), false);
    assert.equal(search.advance(Infinity), true);
    const grids = [];
    const hits = await search.decode(async (d, n) => {
      grids.push(d);
      return String(n);
    });
    assert.equal(hits.length, 3);
    return { hits, grids, checks };
  }
  const uninterrupted = await run(false);
  const resumed = await run(true);
  assert.equal(resumed.checks, uninterrupted.checks + 1);
  assert.deepEqual(resumed.hits, uninterrupted.hits);
  assert.deepEqual(resumed.grids, uninterrupted.grids);
});
