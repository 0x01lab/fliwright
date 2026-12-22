import { crc32 } from 'node:zlib';

// Keep the observation with the exact frame through artifact transport and
// offline imports. No route names, labels or widget keys enter the PNG.
export function withNavigation(png: Buffer, selection: { index: number; count: number }): Buffer {
  const { index, count } = selection;
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(count) || index < 0 || index >= count || count < 2 ||
      png.length < 45 || png.toString('ascii', 12, 16) !== 'IHDR') return png;
  const data = Buffer.from(`tEXtFliwright.Navigation\0${index}/${count}`);
  const chunk = Buffer.alloc(data.length + 8);
  chunk.writeUInt32BE(data.length - 4);
  data.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(data), data.length + 4);
  return Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
}
