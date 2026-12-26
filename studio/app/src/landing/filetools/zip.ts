// Several files in one download, made in the browser: a zip that stores them as they are (sound does not get smaller).
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (parts: readonly Uint8Array[]) => { let c = 0xffffffff; for (const p of parts) for (let i = 0; i < p.length; i++) c = TABLE[(c ^ p[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** The zip, in parts for a Blob. Names are UTF-8. */
export function zip(files: readonly { name: string; parts: Uint8Array[] }[]): Uint8Array[] {
  const out: Uint8Array[] = []; const list: Uint8Array[] = [];
  let at = 0;
  for (const f of files) {
    const name = new TextEncoder().encode(f.name);
    const size = f.parts.reduce((n, p) => n + p.length, 0);
    const crc = crc32(f.parts);
    const about = (head: Uint8Array, from: number) => {
      const v = new DataView(head.buffer);
      v.setUint16(from, 20, true); v.setUint16(from + 2, 0x800, true); v.setUint32(from + 8, 0x210000, true);   // UTF-8 names; 1 January 1980
      v.setUint32(from + 10, crc, true); v.setUint32(from + 14, size, true); v.setUint32(from + 18, size, true); v.setUint16(from + 22, name.length, true);
      return v;
    };
    const local = new Uint8Array(30 + name.length); about(local, 4).setUint32(0, 0x04034b50, true); local.set(name, 30);
    const entry = new Uint8Array(46 + name.length); const v = about(entry, 6);
    v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); v.setUint32(42, at, true); entry.set(name, 46);
    list.push(entry); out.push(local, ...f.parts);
    at += local.length + size;
  }
  const end = new Uint8Array(22); const v = new DataView(end.buffer);
  const listSize = list.reduce((n, e) => n + e.length, 0);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, listSize, true); v.setUint32(16, at, true);
  return [...out, ...list, end];
}
