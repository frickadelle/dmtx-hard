import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rsDecode } from '../src/rs.ts';
import { SIZES, makePlacement } from '../src/ecc200.ts';

// ZXing-WASM 2.2.4, DataMatrix 10x10 for "Ab7", quiet zone removed.
const symbol = Uint8Array.of(66, 99, 56, 127, 115, 139, 241, 189);
test('all single-byte errors, with and without a known position', () => {
  for (let i = 0; i < symbol.length; i++) {
    for (let v = 1; v <= 255; v++) {
      const damaged = symbol.slice();
      damaged[i] ^= v;
      for (const known of [[], [i]]) {
        assert.deepEqual(rsDecode(damaged, 3, 5, known), symbol.slice(0, 3));
      }
    }
  }
});

test('all nine ECC200 sizes at every error/erasure budget', () => {
  // Any all-zero word has zero syndromes. Linearity makes the error
  // pattern independent of the original payload.
  let seed = 919;
  const rand = n => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) % n;
  for (const [k, r] of Object.values(SIZES)) {
    const expected = new Uint8Array(k);
    for (let e = 0; 2 * e <= r; e++) {
      for (let s = 0; 2 * e + s <= r; s++) {
        const word = new Uint8Array(k + r);
        const pool = [...word.keys()];
        const positions = [];
        for (let i = 0; i < e + s; i++) {
          const [pos] = pool.splice(rand(pool.length), 1);
          positions.push(pos);
          word[pos] = 1 + rand(255);
        }
        assert.deepEqual(rsDecode(word, k, r, positions.slice(0, s)), expected,
          `k=${k} r=${r} errors=${e} erasures=${s}`);
      }
    }
  }
});

test('refuse impossible erasure positions and excessive known damage', () => {
  for (const positions of [[-1], [8], [1, 1], [1.5], [0, 1, 2, 3, 4, 5]]) {
    assert.equal(rsDecode(symbol, 3, 5, positions), null);
  }
});

test('rescue rejects noise even with the repaired erasure decoder', async () => {
  const { decodeShieldMatrix } = await import('../src/pipeline.ts');
  let state = 222;
  const random = () => (state = Math.imul(state, 1664525) + 1013904223 >>> 0) / 2 ** 32;
  for (const n of [10, 12, 14]) {
    for (let i = 0; i < 200; i++) {
      const noise = Float32Array.from({ length: n * n }, random);
      assert.equal(decodeShieldMatrix(noise, n), null, `size=${n} sample=${i}`);
    }
  }
});

test('each ECC200 block fits its symbol grid exactly', () => {
  for (const [size, [data, ecc]] of Object.entries(SIZES)) {
    const inner = Number(size) - 2;
    assert.equal(makePlacement(inner, inner).order.length, 8 * (data + ecc), size);
  }
});

test('rescue recovers a genuine mixed-case code with a damaged byte', async () => {
  const { decodeShieldMatrix } = await import('../src/pipeline.ts');
  const matrix = new Float32Array(100);
  for (const [bit, row, col] of makePlacement(8, 8).order) {
    matrix[row * 10 + col] = symbol[bit >> 3] >> (7 - (bit & 7)) & 1;
  }
  assert.equal(decodeShieldMatrix(matrix, 10)?.text, 'Ab7');
  matrix[11] ^= 1;
  assert.equal(decodeShieldMatrix(matrix, 10)?.text, 'Ab7');
});
