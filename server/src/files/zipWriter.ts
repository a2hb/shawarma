// A ZIP file written to disk one member at a time (the parts pack, render/partsPack.ts): each member is read from
// its own file as a stream and compressed (deflate), so memory stays at one block however big the WAVs are. A
// member's size and checksum are known only after it is written, so they go in a data descriptor after it and in
// the central directory at the end (the usual form of a streamed ZIP; every unzip reads it). Names are UTF-8.
// No ZIP64: a pack is far below 4 GB and 65,535 files, and `add` refuses anything bigger.
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import { Writable, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';

const MAX = 0xffffffff;
const dosTime = (d: Date) => ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff;
const dosDate = (d: Date) => (((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;

const isPart = (name: string) => name.length > 0 && !/[\\/\0]|\.\./.test(name) && !name.startsWith('.');
/** A plain file name, or one inside one folder (`web/track.json`): never a way out of where the zip is opened. */
export const isZipName = (name: string) => Buffer.byteLength(name) <= 255 && name.split('/').length <= 2 && name.split('/').every(isPart);

export interface ZipMember { name: string; bytes: number; zipped: number; crc: number }

export interface ZipWriter {
  /** Adds the file at `src` (or these bytes) under `name`. */
  add(name: string, src: string | Uint8Array): Promise<ZipMember>;
  /** Writes the directory and closes the file. Returns the members and the zip's size. */
  finish(): Promise<{ members: ZipMember[]; bytes: number }>;
  /** Closes and removes the file (after a failure). */
  abort(): Promise<void>;
}

export async function createZip(file: string, opts: { when?: Date; level?: number } = {}): Promise<ZipWriter> {
  const when = opts.when ?? new Date();
  const out = createWriteStream(file, { flags: 'w' });
  let failed: Error | null = null;
  out.on('error', (e) => { failed = e; });
  let offset = 0;
  const entries: (ZipMember & { at: number; nameBytes: Buffer })[] = [];
  const write = (b: Buffer) => new Promise<void>((resolve, reject) => {
    if (failed) { reject(failed); return; }
    offset += b.length;
    out.write(b, (e) => (e ? reject(e) : resolve()));
  });
  const close = () => new Promise<void>((resolve) => { if (out.closed) resolve(); else { out.once('close', () => resolve()); out.end(); } });

  return {
    async add(name, src) {
      if (!isZipName(name)) throw new Error(`not a file name for a zip: ${JSON.stringify(name)}`);
      if (entries.some((e) => e.name.toLowerCase() === name.toLowerCase())) throw new Error(`the zip already has a file named ${name}`);
      if (entries.length >= 0xfffe) throw new Error('too many files for one zip');
      const nameBytes = Buffer.from(name, 'utf8');
      const at = offset;
      const head = Buffer.alloc(30);
      head.writeUInt32LE(0x04034b50, 0);
      head.writeUInt16LE(20, 4);                 // version needed: deflate
      head.writeUInt16LE(0x0808, 6);             // bit 3: sizes follow the data; bit 11: UTF-8 name
      head.writeUInt16LE(8, 8);                  // deflate
      head.writeUInt16LE(dosTime(when), 10);
      head.writeUInt16LE(dosDate(when), 12);
      head.writeUInt16LE(nameBytes.length, 26);
      await write(Buffer.concat([head, nameBytes]));
      let crc = 0;
      let bytes = 0;
      let zipped = 0;
      const deflate = zlib.createDeflateRaw({ level: opts.level ?? 3 });
      const sink = new Writable({
        write: (chunk: Buffer, _enc, cb) => { zipped += chunk.length; write(chunk).then(() => cb(), cb); },
      });
      const count = async function* (source: AsyncIterable<Buffer>) {
        for await (const chunk of source) { crc = zlib.crc32(chunk, crc); bytes += chunk.length; yield chunk; }
      };
      const source = typeof src === 'string' ? createReadStream(src, { highWaterMark: 1 << 20 }) : (async function* () { yield Buffer.from(src); })();
      await pipeline(source, count, deflate, sink);
      if (bytes > MAX || zipped > MAX || offset > MAX) throw new Error('the zip would be larger than 4 GB');
      const desc = Buffer.alloc(16);
      desc.writeUInt32LE(0x08074b50, 0);
      desc.writeUInt32LE(crc >>> 0, 4);
      desc.writeUInt32LE(zipped, 8);
      desc.writeUInt32LE(bytes, 12);
      await write(desc);
      const m = { name, bytes, zipped, crc: crc >>> 0 };
      entries.push({ ...m, at, nameBytes });
      return m;
    },
    async finish() {
      const start = offset;
      for (const e of entries) {
        const h = Buffer.alloc(46);
        h.writeUInt32LE(0x02014b50, 0);
        h.writeUInt16LE(20, 4);
        h.writeUInt16LE(20, 6);
        h.writeUInt16LE(0x0808, 8);
        h.writeUInt16LE(8, 10);
        h.writeUInt16LE(dosTime(when), 12);
        h.writeUInt16LE(dosDate(when), 14);
        h.writeUInt32LE(e.crc, 16);
        h.writeUInt32LE(e.zipped, 20);
        h.writeUInt32LE(e.bytes, 24);
        h.writeUInt16LE(e.nameBytes.length, 28);
        h.writeUInt32LE(e.at, 42);
        await write(Buffer.concat([h, e.nameBytes]));
      }
      const size = offset - start;
      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0);
      end.writeUInt16LE(entries.length, 8);
      end.writeUInt16LE(entries.length, 10);
      end.writeUInt32LE(size, 12);
      end.writeUInt32LE(start, 16);
      await write(end);
      await close();
      if (failed) throw failed;
      return { members: entries.map(({ name, bytes, zipped, crc }) => ({ name, bytes, zipped, crc })), bytes: offset };
    },
    async abort() {
      await close().catch(() => {});
      await fs.rm(file, { force: true });
    },
  };
}

/**
 * Reads a ZIP made by createZip back (tests, and nothing else: it holds every member in memory): each member's
 * name and bytes, from the central directory, with its checksum checked.
 */
export async function readZip(file: string): Promise<{ name: string; data: Buffer }[]> {
  const b = await fs.readFile(file);
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('not a zip: no end record');
  const n = b.readUInt16LE(end + 10);
  let o = b.readUInt32LE(end + 16);
  const out: { name: string; data: Buffer }[] = [];
  for (let i = 0; i < n; i++) {
    if (b.readUInt32LE(o) !== 0x02014b50) throw new Error('not a zip: bad directory entry');
    const method = b.readUInt16LE(o + 10);
    const crc = b.readUInt32LE(o + 16);
    const zipped = b.readUInt32LE(o + 20);
    const size = b.readUInt32LE(o + 24);
    const nameLen = b.readUInt16LE(o + 28);
    const extra = b.readUInt16LE(o + 30);
    const comment = b.readUInt16LE(o + 32);
    const at = b.readUInt32LE(o + 42);
    const name = b.toString('utf8', o + 46, o + 46 + nameLen);
    if (b.readUInt32LE(at) !== 0x04034b50) throw new Error(`not a zip: bad member header for ${name}`);
    const dataAt = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28);
    const raw = b.subarray(dataAt, dataAt + zipped);
    const data = method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw);
    if (data.length !== size || zlib.crc32(data) >>> 0 !== crc) throw new Error(`the zip's member ${name} is damaged`);
    out.push({ name, data });
    o += 46 + nameLen + extra + comment;
  }
  return out;
}

/** One file out of a ZIP made by createZip, as a stream, without reading the rest; null when it is not in there. */
export async function openZipMember(file: string, name: string): Promise<{ bytes: number; stream: Readable } | null> {
  const fh = await fs.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const end = Buffer.alloc(22);
    await fh.read(end, 0, 22, size - 22);
    if (size < 22 || end.readUInt32LE(0) !== 0x06054b50) throw new Error('not a zip: no end record');
    const dir = Buffer.alloc(end.readUInt32LE(12));
    await fh.read(dir, 0, dir.length, end.readUInt32LE(16));
    for (let o = 0; o < dir.length;) {
      const nameLen = dir.readUInt16LE(o + 28);
      if (dir.toString('utf8', o + 46, o + 46 + nameLen) === name) {
        const zipped = dir.readUInt32LE(o + 20);
        const at = dir.readUInt32LE(o + 42);
        const head = Buffer.alloc(30);
        await fh.read(head, 0, 30, at);
        const from = at + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
        const src = createReadStream(file, { start: from, end: from + zipped - 1 });
        const stream = zlib.createInflateRaw();
        src.on('error', (e) => stream.destroy(e));
        stream.on('close', () => src.destroy());
        return { bytes: dir.readUInt32LE(o + 24), stream: src.pipe(stream) };
      }
      o += 46 + nameLen + dir.readUInt16LE(o + 30) + dir.readUInt16LE(o + 32);
    }
    return null;
  } finally {
    await fh.close();
  }
}
