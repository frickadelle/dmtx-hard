import { writeBarcode } from 'zxing-wasm/writer';
import { toRGBA } from '../src/image.ts';

const { symbol, error } = await writeBarcode('A7Z', { format: 'DataMatrix' });
if (error) throw new Error(error);

// 10×10 modules, six pixels each. The writer adds a one-module quiet zone.
export function seal(size, damaged, center = size / 2) {
  const data = new Uint8Array(size * size).fill(255);
  for (let y = 0; y < 60; y++) {
    for (let x = 0; x < 60; x++) {
      if (damaged && (x < 6 || y >= 54)) continue; // erase the solid L
      const i = 1 + Math.floor(x / 6);
      const j = 1 + Math.floor(y / 6);
      data[(center - 30 + y) * size + center - 30 + x] = symbol.data[j * symbol.width + i];
    }
  }
  return { data, width: size, height: size };
}

export function photo(size, damaged, center = size / 2) {
  const image = toRGBA(seal(size, damaged, center));
  const lo = Math.max(0, center - 48);
  const hi = Math.min(size - 1, center + 48);
  for (let y = lo; y <= hi; y++) {
    for (let x = lo; x <= hi; x++) image.data[(y * size + x) * 4 + 2] = 0;
  }
  return image;
}
