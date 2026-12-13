/**
 * Reed-Solomon decoder over GF(256) with erasure support for ECC200.
 *
 * Field: prime poly 0x12d, generator α=2, fcr=1 (DataMatrix spec).
 * Received bytes are highest degree first. All auxiliary polynomials
 * below use ascending powers, including the syndrome polynomial.
 */

const PRIM = 0x12d;
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= PRIM;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

function mul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function div(a: number, b: number): number {
  if (a === 0) return 0;
  return EXP[(LOG[a] + 255 - LOG[b]) % 255];
}

function polyMul(a: number[], b: number[]): number[] {
  const out = new Array(a.length + b.length - 1).fill(0);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === 0) continue;
    for (let j = 0; j < b.length; j++) {
      out[i + j] ^= mul(a[i], b[j]);
    }
  }
  return out;
}

function evaluate(p: number[], x: number): number {
  let y = 0;
  for (let i = p.length - 1; i >= 0; i--) y = mul(y, x) ^ p[i];
  return y;
}

// Berlekamp–Massey on the syndrome sequence after removing known erasures.
function errorLocator(s: number[]): number[] {
  let current = [1];
  let previous = [1];
  let degree = 0;
  let shift = 1;
  let scale = 1;
  for (let i = 0; i < s.length; i++, shift++) {
    let discrepancy = s[i];
    for (let j = 1; j <= degree; j++) discrepancy ^= mul(current[j], s[i - j]);
    if (discrepancy === 0) continue;
    const before = current.slice();
    const factor = div(discrepancy, scale);
    for (let j = 0; j < previous.length; j++) {
      current[j + shift] = (current[j + shift] ?? 0) ^ mul(factor, previous[j]);
    }
    if (2 * degree <= i) {
      degree = i + 1 - degree;
      previous = before;
      scale = discrepancy;
      shift = 0;
    }
  }
  return current;
}

/** Correct a single ECC200 block, returning only its data bytes. */
export function rsDecode(
  cw: Uint8Array,
  nData: number,
  nEcc: number,
  erasePos: number[] = [],
  reserve = 0,
): Uint8Array | null {
  if (cw.length !== nData + nEcc || cw.length > 255 || nEcc < 1 || nData < 1) return null;
  if (reserve < 0 || !Number.isInteger(reserve) || erasePos.length + reserve > nEcc) return null;
  if (new Set(erasePos).size !== erasePos.length ||
      erasePos.some(p => !Number.isInteger(p) || p < 0 || p >= cw.length)) return null;

  const msg = Array.from(cw);
  function syndrome(i: number): number {
    let sum = 0;
    for (const byte of msg) sum = mul(sum, EXP[i + 1]) ^ byte;
    return sum;
  }
  const s = Array.from({ length: nEcc }, (_, i) => syndrome(i));
  if (s.every(x => x === 0)) return cw.slice(0, nData);

  // The first v terms of S times the erasure locator still contain
  // contributions from the v known positions. Discard precisely those.
  let known = [1];
  for (const p of erasePos) known = polyMul(known, [1, EXP[msg.length - 1 - p]]);
  const reduced = polyMul(s, known).slice(erasePos.length, nEcc);
  const unknown = errorLocator(reduced);
  if (2 * (unknown.length - 1) + reserve > reduced.length) return null;

  const locator = polyMul(known, unknown);
  const omega = polyMul(s, locator).slice(0, nEcc);
  const derivative = locator.slice(1).map((v, i) => i % 2 === 0 ? v : 0);
  let roots = 0;
  for (let pos = 0; pos < msg.length; pos++) {
    const x = EXP[255 - (msg.length - 1 - pos)];
    if (evaluate(locator, x) !== 0) continue;
    const denominator = evaluate(derivative, x);
    if (!denominator) return null;
    msg[pos] ^= div(evaluate(omega, x), denominator);
    roots++;
  }
  if (roots !== locator.length - 1 || s.some((_, i) => syndrome(i) !== 0)) return null;
  return Uint8Array.from(msg.slice(0, nData));
}
