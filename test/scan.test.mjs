import assert from 'node:assert/strict';
import test from 'node:test';
import { scanImageData, scanChannels, toChannels } from '../src/index.ts';
import { scanSource } from '../src/pipeline.ts';
import { alignmentScore, rescueScan } from '../src/rescue.ts';
import { decodeMatrix } from '../src/ecc200.ts';
import { photo, seal } from './seal.mjs';

test('a sticker hit skips full-frame processing', async () => {
  const { data, width, height } = photo(800, false);
  const hits = await scanSource({
    width, height, rgba: data,
    sticker: (_, __, half) => {
      const patch = photo(2 * half, false);
      return toChannels(patch.data, patch.width, patch.height);
    },
    full: () => assert.fail('requested the full frame'),
  });
  assert.equal(hits[0].text, 'A7Z');
  assert.match(hits[0].recipe, /^yellow@/);
});

test('clipped sticker crops match pre-split channels on both edges', async () => {
  for (const center of [40, 760]) {
    const image = photo(800, false, center);
    const hits = await scanImageData(image);
    assert.equal(hits[0].text, 'A7Z');
    assert.match(hits[0].recipe, /^yellow@/);
    assert.deepEqual(hits, await scanChannels(toChannels(image.data, 800, 800)));
  }
});

test('rescue ranks by the full-grid score and decodes each finalist once', async () => {
  const scores = [];
  const hits = await rescueScan(seal(144, true), async (d, n) => {
    scores.push(alignmentScore({ d, n }));
    return decodeMatrix(d, n, [0.5])?.text ?? null;
  });
  assert.equal(scores.length, 3);
  assert.equal(hits[0].text, 'A7Z');
  assert.equal(hits[0].score, scores[0]);
  assert.equal(hits[0].pitch, 6);
  assert.equal(hits[0].angle, 0);
});

test('a damaged sticker falls through to rescue', async () => {
  const hits = await scanImageData(photo(448, true));
  assert.deepEqual(hits.map(({ text, source }) => [text, source]), [['A7Z', 'rescue']]);
});
