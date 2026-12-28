/**
 * @finn/dmtx-hard — robust DataMatrix scanning for damaged German
 * registration seals. Browser-first; also runs under Node for testing.
 *
 * Public API:
 *   scanImageData(imageData)  — browser canvas ImageData
 *   scanRGBA(data, w, h)      — raw RGBA buffer
 *   scanBlob(blob)            — File/Blob from <input type=file> or camera
 */
import type { Gray } from './image.ts';
import { scanSource, scanChannels, scanGray, type Channels, type ScanHit, type ScanOptions } from './pipeline.ts';

export type { ScanHit, ScanOptions, Gray, Channels };
export { scanGray, scanChannels };

/** Native luma and HSV value. Only the whole-frame pass downsizes these. */
export function toChannels(
  data: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  maxDim = 1600,
): Channels {
  return { ...split(data, width, 0, 0, width, height), rgba: data };
}

function split(
  data: Uint8Array | Uint8ClampedArray,
  stride: number,
  x: number,
  y: number,
  width: number,
  height: number,
): Channels {
  const gray = new Uint8Array(width * height);
  const value = new Uint8Array(width * height);
  for (let row = 0, i = 0; row < height; row++) {
    let j = ((y + row) * stride + x) * 4;
    for (let col = 0; col < width; col++, i++, j += 4) {
      const r = data[j];
      const g = data[j + 1];
      const b = data[j + 2];
      gray[i] = (r * 299 + g * 587 + b * 114) / 1000 | 0;
      value[i] = r > g ? (r > b ? r : b) : g > b ? g : b;
    }
  }
  return { gray: { data: gray, width, height }, value: { data: value, width, height } };
}

export async function scanRGBA(
  data: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  opts?: ScanOptions,
): Promise<ScanHit[]> {
  let full: Channels | undefined;
  return scanSource({
    width, height, rgba: data,
    full: () => full ??= toChannels(data, width, height),
    sticker: (cx, cy, half) => {
      const x = Math.max(0, cx - half);
      const y = Math.max(0, cy - half);
      return split(data, width, x, y, Math.min(width, cx + half) - x, Math.min(height, cy + half) - y);
    },
  }, opts);
}

export async function scanImageData(
  image: { data: Uint8ClampedArray; width: number; height: number },
  opts?: ScanOptions,
): Promise<ScanHit[]> {
  return scanRGBA(image.data, image.width, image.height, opts);
}

/**
 * Decode an image Blob/File (browser). Uses createImageBitmap + OffscreenCanvas
 * so it works on the main thread and inside workers.
 */
export async function scanBlob(blob: Blob, opts?: ScanOptions): Promise<ScanHit[]> {
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2d context unavailable');
  ctx.drawImage(bitmap, 0, 0);
  const img = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  bitmap.close();
  return scanImageData(img, opts);
}
