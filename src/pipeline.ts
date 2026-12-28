/**
 * Full DataMatrix scan pipeline for damaged German registration seals.
 *
 * Stage A: hypothesis ladder over seal crops × channels × binarizations ×
 *          scales × mirror, each fed to the zxing-wasm decoder.
 * Stage B: grid-rescue search + own ECC200 decoder with erasure support, for
 *          codes whose finder pattern is physically destroyed.
 */
import { readBarcodes } from 'zxing-wasm/reader';
import {
  type Gray,
  resize,
  crop,
  otsuBin,
  adaptiveThresholdMean,
} from './image.ts';

/**
 * Centroid of the largest yellow region (the seal's coat-of-arms sticker).
 * The shield DataMatrix always sits on it, making yellow a strong localisation
 * prior that heraldry-textured grey-scale peaks lack.
 */
function yellowCentroid(rgb: Uint8Array | Uint8ClampedArray, width: number, height: number): { x: number; y: number } | null {
  const xs: number[] = [];
  const ys: number[] = [];
  const step = Math.max(1, Math.round(Math.min(width, height) / 500));
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const j = (y * width + x) * 4;
      const r = rgb[j];
      const g = rgb[j + 1];
      const b = rgb[j + 2];
      // sticker yellow: r≈g, both well above blue; rejects the gold rim (r>g)
      if (Math.abs(r - g) > 40 || g - b < 40 || g < 110 || r < 110) continue;
      xs.push(x);
      ys.push(y);
    }
  }
  if (xs.length < 20) return null;
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  return { x: xs[xs.length >> 1], y: ys[ys.length >> 1] }; // median: robust to outliers
}
import { createGridSearch, densityPeaks, normalize } from './rescue.ts';
import type { RescueHit } from './rescue.ts';
import { decodeMatrix } from './ecc200.ts';

export interface ScanHit {
  text: string;
  source: 'zxing' | 'rescue';
  recipe?: string;
  score?: number;
}

export interface ScanOptions {
  /** max dimension for the stage-A base image */
  maxDim?: number;
  /** enable grid rescue between the initial and extended ZXing passes */
  rescue?: boolean;
  /** stop at the first decoded code (fast, but may miss the shield code) */
  firstOnly?: boolean;
  /** also try enlarged and wide crops on high-resolution photos */
  exhaustiveZXing?: boolean;
  /** total budget for both ZXing passes in ms (default 15000) */
  budgetMs?: number;
  /** total budget for both rescue passes in ms (default 60000) */
  rescueBudgetMs?: number;
  verbose?: boolean;
}

export interface Channels {
  /** luma */
  gray: Gray;
  /** HSV value = max(r,g,b); survives coloured overprints better */
  value: Gray;
  /** optional RGBA source for colour priors (yellow sticker) */
  rgba?: Uint8Array | Uint8ClampedArray;
}

// Each decode completes before the next variant reuses this RGBA buffer.
async function decodeOne(g: Gray, mirror: boolean, data: ImageData['data']): Promise<string[]> {
  const { width, height } = g;
  const step = mirror ? -1 : 1;
  for (let y = 0, j = 0; y < height; y++) {
    let i = y * width + (mirror ? width - 1 : 0);
    for (let x = 0; x < width; x++, i += step, j += 4) {
      data[j] = data[j + 1] = data[j + 2] = g.data[i];
      data[j + 3] = 255;
    }
  }
  try {
    const res = await readBarcodes({ data, width, height, colorSpace: 'srgb' }, {
      formats: ['DataMatrix'],
      tryDownscale: true,
      tryInvert: true,
      tryRotate: true,
    });
    return res.filter((r) => r.text).map((r) => r.text);
  } catch {
    return [];
  }
}

/** Binarization variants for one channel image, cheapest first. */
function* variants(img: Gray, set: 'fast' | 'all'): Generator<[string, Gray]> {
  yield ['raw', img];
  yield ['otsu', otsuBin(img)];
  yield ['ad61', adaptiveThresholdMean(img, 61, 9)];
  if (set === 'all') {
    yield ['ad31', adaptiveThresholdMean(img, 31, 9)];
    yield ['ad121', adaptiveThresholdMean(img, 121, 9)];
  }
}

interface Region {
  name: string;
  ch: Channels;
  scales: number[];
  set: 'fast' | 'all';
}

interface Source {
  width: number;
  height: number;
  rgba?: Channels['rgba'];
  full(): Channels;
  sticker(cx: number, cy: number, half: number): Channels;
}

function cropAt(ch: Channels, cx: number, cy: number, half: number): Channels {
  return {
    gray: crop(ch.gray, cx - half, cy - half, cx + half, cy + half),
    value: crop(ch.value, cx - half, cy - half, cx + half, cy + half),
  };
}

type Point = [number, number];

function* fallbackRegions(ch: Channels, full: Channels, peaks: Point[], compact: boolean): Generator<Region> {
  const minDim = Math.min(ch.gray.width, ch.gray.height);
  for (const frac of [0.09, 0.16]) {
    const half = Math.round(minDim * frac);
    if (half < 40) continue;
    for (const [px, py] of peaks) {
      yield {
        name: `peak@${Math.round(px)},${Math.round(py)}/${frac}`,
        ch: cropAt(ch, px, py, half),
        scales: compact ? [1] : [1, 1.8],
        set: compact ? 'fast' : 'all',
      };
    }
  }
  if (compact) return;
  for (const frac of [0.28, 0.45]) {
    const half = Math.round(minDim * frac);
    for (const [px, py] of peaks.slice(0, 2)) {
      yield {
        name: `peak@${Math.round(px)},${Math.round(py)}/${frac}`,
        ch: cropAt(ch, px, py, half),
        scales: [1],
        set: 'all',
      };
    }
  }
  yield { name: 'full-up', ch: full, scales: [2, 4], set: 'all' };
}

function rescueRegions(gray: Gray, sticker: Point | null, peaks: Point[]) {
  const targets = peaks.slice(0, 3);
  if (sticker) targets.unshift(sticker);
  const regions: Array<() => Gray> = [];
  for (const [x, y] of targets) {
    for (const frac of [0.09, 0.16]) {
      const half = Math.round(Math.min(gray.width, gray.height) * frac);
      if (half < 40) continue;
      regions.push(() => crop(gray, x - half, y - half, x + half, y + half));
    }
  }
  return regions;
}

const SHIELD_RE = /^[A-Za-z0-9]{3}$/;

/** shield codes are the 3-character payloads printed on the coat of arms */
const isShieldHit = (h: ScanHit) => SHIELD_RE.test(h.text);
const shieldFirst = (a: ScanHit, b: ScanHit) => Number(isShieldHit(b)) - Number(isShieldHit(a));

export async function scanChannels(ch: Channels, opts: ScanOptions = {}): Promise<ScanHit[]> {
  return scanSource({
    width: ch.gray.width, height: ch.gray.height, rgba: ch.rgba,
    full: () => ch,
    sticker: (cx, cy, half) => cropAt(ch, cx, cy, half),
  }, opts);
}

/** Keep looking for the shield even if the easier right-side code decodes first. */
export async function scanSource(source: Source, opts: ScanOptions = {}): Promise<ScanHit[]> {
  const hits: ScanHit[] = [];
  const done = () => opts.firstOnly ? hits.length > 0 : hits.some(isShieldHit);
  const finish = () => opts.firstOnly ? hits : hits.sort(shieldFirst);
  let zxingDeadline = Date.now() + (opts.budgetMs ?? 15000);
  async function scan(region: Region, channel?: 'gray' | 'value') {
    if (Date.now() >= zxingDeadline) return;
    for (const scale of region.scales) {
      const w = Math.round(region.ch.gray.width * scale);
      const h = Math.round(region.ch.gray.height * scale);
      if (Math.max(w, h) > 3200 || Math.min(w, h) < 24) continue;
      const pixels = new Uint8ClampedArray(w * h * 4);
      for (const [cname, base] of [['gray', region.ch.gray], ['value', region.ch.value]] as const) {
        if (channel && channel !== cname) continue;
        const scaled = scale === 1 ? base : resize(base, w, h);
        for (const [vname, v] of variants(scaled, region.set)) {
          for (const mirror of [false, true]) {
            if (Date.now() >= zxingDeadline) return;
            for (const text of await decodeOne(v, mirror, pixels)) {
              if (hits.some((hit) => hit.text === text)) continue;
              hits.push({
                text,
                source: 'zxing',
                recipe: `${region.name}/${cname}/${vname}/s${scale}${mirror ? '/mirror' : ''}`,
              });
            }
          }
          // stop as soon as the priority target (shield code) is found
          if (done()) return;
          if (Date.now() >= zxingDeadline) return;
        }
      }
    }
  }

  const { width, height, rgba } = source;
  const yc = rgba && yellowCentroid(rgba, width, height);
  function stickerRegion(frac: number, scales: number[]): Region | null {
    const half = Math.round(Math.min(width, height) * frac);
    if (!yc || half < 40) return null;
    return {
      name: `yellow@${yc.x},${yc.y}/${frac}`,
      ch: source.sticker(yc.x, yc.y, half),
      scales,
      set: 'all',
    };
  }

  let remaining = opts.rescue === false ? 0 : (opts.rescueBudgetMs ?? 60000);
  const early = remaining > 0 && !opts.firstOnly;
  // On large photos the native peak crops already span hundreds of pixels.
  // Leave the wider field to the full-frame pass and fine detail to grid rescue.
  const compact = early && !opts.exhaustiveZXing && Math.min(width, height) >= 1600;
  const small = stickerRegion(0.07, early ? [1] : [1, 1.8]);
  if (small) await scan(small);
  if (done()) return finish();
  if (!early) {
    const large = stickerRegion(0.13, [1, 1.8]);
    if (large) await scan(large);
    if (done()) return finish();
  }

  const ch = source.full();
  const scale = Math.min(1, (opts.maxDim ?? 1600) / Math.max(width, height));
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  const full = scale < 1 ? { gray: resize(ch.gray, w, h), value: resize(ch.value, w, h) } : ch;
  const frame: Region = { name: 'full', ch: full, scales: [1], set: 'fast' };
  await scan(frame, early ? 'gray' : undefined);
  if (done()) return finish();

  // Only density peaks are measured in the resized image. The sticker is already native.
  const up = 1 / scale;
  const peaks = densityPeaks(normalize(full.gray), 4, Math.max(8, Math.round(Math.min(w, h) / 28)))
    .map(([x, y]): Point => [x * up, y * up]);
  const pending = rescueRegions(ch.gray, yc ? [yc.x, yc.y] : null, peaks);
  const thresholds: number[] = [];
  for (let t = 0.3; t <= 0.75; t += 0.05) thresholds.push(t);

  let search: ReturnType<typeof createGridSearch> | undefined;
  async function rescue(budget: number) {
    const start = Date.now();
    const until = start + budget;
    while (pending.length && Date.now() < until) {
      search ??= createGridSearch(pending[0](), { verbose: opts.verbose });
      if (!search.advance(until) && budget < remaining) break;
      const results = await search.decode(async (mu, n) => decodeMatrix(mu, n, thresholds)?.text ?? null);
      search = undefined;
      pending.shift();
      for (const { text } of results) {
        if (!hits.some((hit) => hit.text === text)) hits.push({ text, source: 'rescue' });
      }
      if (done()) break;
    }
    const elapsed = Date.now() - start;
    remaining -= elapsed;
    zxingDeadline += elapsed;
  }

  // Give rescue a bounded head start without taking time from the ZXing ladder.
  if (early) {
    await rescue(Math.min(2500, remaining));
    if (done()) return finish();
    await scan(frame, 'value');
    if (done()) return finish();
    if (small && !compact) await scan({ ...small, scales: [1.8] });
    if (done()) return finish();
    const large = stickerRegion(0.13, compact ? [1] : [1, 1.8]);
    if (large) await scan(large);
    if (done()) return finish();
  }
  for (const region of fallbackRegions(ch, full, peaks, compact)) {
    if (Date.now() >= zxingDeadline) break;
    await scan(region);
    if (done()) return finish();
  }
  if (remaining > 0) await rescue(remaining);
  return finish();
}

export async function scanGray(gray: Gray, opts: ScanOptions = {}): Promise<ScanHit[]> {
  return scanChannels({ gray, value: gray }, opts);
}

export type { RescueHit };
