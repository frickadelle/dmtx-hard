import assert from 'node:assert/strict';
import test from 'node:test';
import { writeBarcode } from 'zxing-wasm/writer';
import { scanGray, scanImageData, scanChannels, toChannels } from '../src/index.ts';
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

test('rescue uses native sticker coordinates before the extended ZXing search', async () => {
  const { data, width, height } = photo(448, true, 350);
  const hits = await scanSource({
    width, height, rgba: data,
    full: () => toChannels(data, width, height),
    sticker: () => assert.fail('extended search started before rescue'),
  }, { maxDim: 8 });
  assert.equal(hits[0].source, 'rescue');
  assert.equal(hits[0].text, 'A7Z');
});

test('disabled rescue and a zero rescue budget skip grid decoding', async () => {
  const image = photo(448, true, 350);
  for (const opts of [{ rescue: false }, { rescueBudgetMs: 0 }]) {
    assert.deepEqual(await scanImageData(image, { ...opts, maxDim: 8 }), []);
  }
});

test('an early miss still tries the larger sticker crop', async () => {
  const { data, width, height } = photo(800, false);
  const blank = new Uint8Array(data.length);
  const hits = await scanSource({
    width, height, rgba: data,
    full: () => toChannels(blank, width, height),
    sticker: (x, y, half) => {
      const patch = photo(half * 2, false);
      return toChannels(half === 56 ? blank : patch.data, patch.width, patch.height);
    },
  }, { maxDim: 80 });
  assert.equal(hits[0].text, 'A7Z');
  assert.match(hits[0].recipe, /^yellow@.*\/0\.13\//);
});

test('firstOnly keeps the original decoder order for a multi-code frame', async () => {
  const width = 400, height = 200;
  const data = new Uint8Array(width * height).fill(255);
  for (const [text, left] of [['ABCDE', 30], ['A7Z', 220]]) {
    const { symbol } = await writeBarcode(text, { format: 'DataMatrix' });
    for (let y = 0; y < symbol.height * 8; y++) {
      for (let x = 0; x < symbol.width * 8; x++) {
        data[(y + 30) * width + x + left] = symbol.data[(y >> 3) * symbol.width + (x >> 3)];
      }
    }
  }
  const image = { data, width, height };
  assert.deepEqual((await scanGray(image, { firstOnly: true })).map(h => h.text), ['ABCDE', 'A7Z']);
  assert.deepEqual((await scanGray(image)).map(h => h.text), ['A7Z', 'ABCDE']);
});
