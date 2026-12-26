import { expect, test } from 'vitest';
import { crc32, zipEntryNames, zipStore } from './zip';

test('crc32 matches the standard check values', () => {
  expect(crc32(new TextEncoder().encode('hello'))).toBe(0x3610a686);
  expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  expect(crc32(new Uint8Array(0))).toBe(0);
});

test('zipStore makes a ZIP that unzip reads back, names in UTF-8', async () => {
  const a = new TextEncoder().encode('first file');
  const b = new Uint8Array(70_000).map((_, i) => i % 251);
  const blob = zipStore([{ name: 'One.mp3', data: a }, { name: 'ليل.mp3', data: b }], new Date(2026, 9, 24, 12, 30, 10));
  const files = readZip(new Uint8Array(await blob.arrayBuffer()));
  expect(files.map((f) => f.name)).toEqual(['One.mp3', 'ليل.mp3']);
  expect(new TextDecoder().decode(files[0].data)).toBe('first file');
  expect(files[1].data).toEqual(b);
});

test('zipEntryNames: safe file names, one per song, never the same twice', () => {
  expect(zipEntryNames(['Night drive', 'a/b:c?', 'Night drive', '  ', 'NIGHT DRIVE'], 'mp3'))
    .toEqual(['Night drive.mp3', 'a-b-c.mp3', 'Night drive (2).mp3', 'Track.mp3', 'NIGHT DRIVE (3).mp3']);
});

/** Reads a stored ZIP the standard way: the end record, then each central entry and its local header. */
function readZip(z: Uint8Array) {
  const v = new DataView(z.buffer, z.byteOffset, z.byteLength);
  const end = z.length - 22;
  expect(v.getUint32(end, true)).toBe(0x06054b50);
  const count = v.getUint16(end + 10, true);
  let at = v.getUint32(end + 16, true);
  const out: { name: string; data: Uint8Array }[] = [];
  for (let i = 0; i < count; i++) {
    expect(v.getUint32(at, true)).toBe(0x02014b50);
    expect(v.getUint16(at + 8, true) & 0x0800).toBe(0x0800);   // UTF-8 names
    const crc = v.getUint32(at + 16, true);
    const size = v.getUint32(at + 20, true);
    const nameLen = v.getUint16(at + 28, true);
    const local = v.getUint32(at + 42, true);
    const name = new TextDecoder().decode(z.subarray(at + 46, at + 46 + nameLen));
    expect(v.getUint32(local, true)).toBe(0x04034b50);
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const data = z.slice(start, start + size);
    expect(crc32(data)).toBe(crc);
    out.push({ name, data });
    at += 46 + nameLen;
  }
  return out;
}
