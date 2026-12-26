import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { useKit } from '../testkit';
import { fakeClient } from '../ai/fake';
import { MemoryKeyStore } from '../ai/keystore';
import { createApp } from './routes';
import { SAMPLE_MAX_BYTES, buildStrudelJson, safeFileName, safeFolderName, sniffAudio } from './samples';

const kit = useKit();
let app: ReturnType<typeof createApp>;
/** The demo project's folder in the file store. */
let projectDir: string;
beforeEach(async () => {
  app = createApp({
    ...kit().deps(), client: fakeClient([]),
    keys: new MemoryKeyStore(), verifyKey: async () => {}, appPorts: [5173], serverPort: 8787,
  });
  await app.request('/api/projects', { method: 'POST', body: JSON.stringify({ name: 'demo' }), headers: { 'content-type': 'application/json' } });
  projectDir = await kit().dir('demo');
});

/** A tiny valid PCM WAV (44-byte header + `frames` 16-bit mono samples). */
function wav(frames = 8): Uint8Array<ArrayBuffer> {
  const b = Buffer.alloc(44 + frames * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + frames * 2, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(44100, 24); b.writeUInt32LE(88200, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(frames * 2, 40);
  return Uint8Array.from(b);
}
const put = (folder: string, file: string, body: BodyInit, headers: Record<string, string> = {}) =>
  app.request(`/api/projects/demo/samples/${folder}/${file}`, { method: 'PUT', body, headers, duplex: 'half' } as RequestInit);
const list = async () => (await (await app.request('/api/projects/demo/samples')).json()) as { folders: { name: string; files: { name: string }[] }[]; mapUrl: string; version: string };
const samplesDir = () => path.join(projectDir, 'samples');
/** The public path of the map (token included), as the runtime would fetch it. */
const mapPath = async () => new URL((await list()).mapUrl).pathname;

test('names: folders become sound names, files keep an allowed audio extension', () => {
  expect(safeFolderName('My Kicks!')).toBe('my_kicks');
  expect(safeFolderName('Café 808')).toBe('cafe_808');
  expect(safeFolderName('808')).toBeNull();          // needs a letter first (s("808") is a number)
  expect(safeFolderName('..')).toBeNull();
  expect(safeFolderName('')).toBeNull();
  expect(safeFileName('Kick 01.WAV')).toBe('kick-01.wav');
  expect(safeFileName('snare.flac')).toBe('snare.flac');
  expect(safeFileName('../evil.wav')).toBeNull();
  expect(safeFileName('a\\b.wav')).toBeNull();
  expect(safeFileName('notes.txt')).toBeNull();
  expect(safeFileName('.wav')).toBeNull();
  expect(safeFileName('song.wav.exe')).toBeNull();
});

test('sniff: the bytes must match the extension', () => {
  expect(sniffAudio(wav(), '.wav')).toBe(true);
  expect(sniffAudio(new TextEncoder().encode('OggS....'), '.ogg')).toBe(true);
  expect(sniffAudio(new TextEncoder().encode('fLaC....'), '.flac')).toBe(true);
  expect(sniffAudio(new TextEncoder().encode('ID3....'), '.mp3')).toBe(true);
  expect(sniffAudio(new Uint8Array([0xff, 0xfb, 0x90, 0]), '.mp3')).toBe(true);
  expect(sniffAudio(new TextEncoder().encode('<html>'), '.wav')).toBe(false);
  expect(sniffAudio(wav(), '.mp3')).toBe(false);
});

test('strudel.json: one entry per folder, files in natural order, relative paths', () => {
  expect(buildStrudelJson([
    { name: 'snare', files: [{ name: 'b.wav', size: 1 }] },
    { name: 'kick', files: [{ name: 'k10.wav', size: 1 }, { name: 'k2.wav', size: 1 }, { name: 'k1.wav', size: 1 }] },
    { name: 'empty', files: [] },
    { name: '../bad', files: [{ name: 'x.wav', size: 1 }] },
  ])).toEqual({ kick: ['kick/k1.wav', 'kick/k2.wav', 'kick/k10.wav'], snare: ['snare/b.wav'] });
  expect(buildStrudelJson([])).toEqual({});
});

test('upload: a wav lands in samples/<folder>/, is listed, and strudel.json is generated', async () => {
  const r = await put('Kicks', 'Big Kick.wav', wav());
  expect(r.status).toBe(200);
  expect(((await r.json()) as { added: object }).added).toEqual({ folder: 'kicks', file: 'big-kick.wav' });
  await put('kicks', 'b.wav', wav());
  const l = await list();
  expect(l.folders).toEqual([{ name: 'kicks', files: [{ name: 'b.wav', size: 60 }, { name: 'big-kick.wav', size: 60 }] }]);
  expect(JSON.parse(await fs.readFile(path.join(samplesDir(), 'strudel.json'), 'utf8'))).toEqual({ kicks: ['kicks/b.wav', 'kicks/big-kick.wav'] });
  expect(l.mapUrl).toMatch(/^http:\/\/127\.0\.0\.1:8787\/samples\/[0-9a-f]{32}\/demo\/strudel\.json$/);
  // the version changes when the files do
  await put('kicks', 'c.wav', wav(16));
  expect((await list()).version).not.toBe(l.version);
});

test('upload: unknown project 404, bad types 415, empty 400', async () => {
  expect((await app.request('/api/projects/nope/samples/kick/a.wav', { method: 'PUT', body: wav() })).status).toBe(404);
  expect((await put('kick', 'a.txt', 'hello')).status).toBe(415);
  expect((await put('kick', 'a.wav', '<html>not audio</html>')).status).toBe(415);
  expect((await put('kick', 'a.mp3', wav())).status).toBe(415);           // a wav named .mp3
  expect((await put('kick', 'a.wav', new Uint8Array())).status).toBe(400);
  expect((await put('123', 'a.wav', wav())).status).toBe(400);            // no usable folder name
  expect((await list()).folders).toEqual([]);
});

test('upload: size limit, declared and streamed', async () => {
  const big = new Uint8Array(SAMPLE_MAX_BYTES + 1);
  big.set(wav());
  expect((await put('kick', 'big.wav', big)).status).toBe(413);
  // no Content-Length: the route counts the streamed bytes
  const stream = new ReadableStream<Uint8Array>({
    start(c) { c.enqueue(wav()); for (let i = 0; i < 26; i++) c.enqueue(new Uint8Array(1024 * 1024)); c.close(); },
  });
  expect((await put('kick', 'big.wav', stream)).status).toBe(413);
  expect(await fs.readdir(path.join(samplesDir(), 'kick')).catch(() => [])).toEqual([]);
});

test('path traversal: folder, file and project ids cannot leave the samples folder', async () => {
  for (const [folder, file] of [['..', 'x.wav'], ['%2e%2e', 'x.wav'], ['kick', '..%2Fx.wav'], ['kick', '%2e%2e%2fsong.wav'], ['kick%2F..', 'x.wav']]) {
    const r = await put(folder, file, wav());
    if (r.status === 200) {
      // sanitised into a plain name inside samples/
      const { added } = (await r.json()) as { added: { folder: string; file: string } };
      expect(added.folder).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(added.file).toMatch(/^[a-z0-9][a-z0-9_-]*\.wav$/);
    } else expect([400, 404, 415]).toContain(r.status);
  }
  expect(await fs.readdir(projectDir).then((d) => d.filter((f) => f.endsWith('.wav')))).toEqual([]);
  expect((await app.request('/api/projects/..%2F..%2Ftmp/samples')).status).toBeGreaterThanOrEqual(400);
  expect([400, 404]).toContain((await app.request('/api/projects/demo/samples/..', { method: 'DELETE' })).status); // URL-normalised away
  expect((await app.request('/api/projects/demo/samples/a%2F..', { method: 'DELETE' })).status).toBe(400);
  expect((await app.request('/api/projects/demo/samples/kick/..%2F..%2Fsong.strudel.js', { method: 'DELETE' })).status).toBe(400);
  // served files: only <folder>/<file> names, inside the project's samples folder
  const base = (await mapPath()).replace(/strudel\.json$/, '');
  await fs.writeFile(path.join(projectDir, 'secret.wav'), wav());
  for (const p of ['..%2Fsecret.wav', 'kick/..%2F..%2Fsecret.wav', '../secret.wav', 'kick/%2e%2e']) {
    expect((await app.request(`${base}${p}`, { headers: { host: '127.0.0.1:8787' } })).status, p).toBe(404);
  }
});

test('delete: a file, then a folder; strudel.json follows', async () => {
  await put('kick', 'a.wav', wav());
  await put('kick', 'b.wav', wav());
  await put('snare', 'a.wav', wav());
  expect((await app.request('/api/projects/demo/samples/kick/a.wav', { method: 'DELETE' })).status).toBe(200);
  expect((await app.request('/api/projects/demo/samples/kick/a.wav', { method: 'DELETE' })).status).toBe(404);
  expect((await app.request('/api/projects/demo/samples/snare', { method: 'DELETE' })).status).toBe(200);
  expect(JSON.parse(await fs.readFile(path.join(samplesDir(), 'strudel.json'), 'utf8'))).toEqual({ kick: ['kick/b.wav'] });
});

test('API guard: the song runtime (Origin: null) and other sites cannot upload or list', async () => {
  expect((await put('kick', 'a.wav', wav(), { origin: 'null' })).status).toBe(403);
  expect((await put('kick', 'a.wav', wav(), { origin: 'https://evil.example' })).status).toBe(403);
  expect((await app.request('/api/projects/demo/samples', { headers: { origin: 'null' } })).status).toBe(403);
  expect((await put('kick', 'a.wav', wav(), { origin: 'http://localhost:5173' })).status).toBe(200);
});

test('runtime files: served with CORS to Origin null under the token; wrong token or host refused', async () => {
  await put('kick', 'a.wav', wav());
  const map = await mapPath();
  const h = { host: '127.0.0.1:8787', origin: 'null' };
  const r = await app.request(map, { headers: h });
  expect(r.status).toBe(200);
  expect(r.headers.get('access-control-allow-origin')).toBe('*');
  expect(await r.json()).toEqual({ kick: ['kick/a.wav'] });
  const f = await app.request(map.replace('strudel.json', 'kick/a.wav'), { headers: h });
  expect(f.status).toBe(200);
  expect(f.headers.get('content-type')).toBe('audio/wav');
  expect(new Uint8Array(await f.arrayBuffer())).toEqual(wav());
  expect((await app.request(map.replace(/[0-9a-f]{32}/, '0'.repeat(32)), { headers: h })).status).toBe(404);
  expect((await app.request(map, { headers: { ...h, host: 'evil.example:8787' } })).status).toBe(403);
  expect((await app.request(map.replace('demo', 'nope'), { headers: h })).status).toBe(404);
  expect((await app.request(map.replace('strudel.json', 'kick/zzz.wav'), { headers: h })).status).toBe(404);
});

test('non-Latin names are kept; names without a letter or digit get a free "sample-<n>" name', async () => {
  expect(safeFileName('طبلة.wav')).toBe('طبلة.wav');
  expect(safeFileName('кик.wav')).toBe('кик.wav');
  expect(safeFileName('Kick ١.wav')).toBe('kick-١.wav');
  expect(safeFileName('Kick ٢.wav')).toBe('kick-٢.wav');
  expect(safeFileName('بيز kick.wav')).not.toBe(safeFileName('سنير kick.wav'));
  expect(safeFileName('أ.wav')).toBe('أ.wav');        // Arabic letters keep their marks (hamza)
  expect(safeFileName('Café.wav')).toBe('cafe.wav');  // Latin accents still fold
  expect(safeFileName('🥁.wav')).toBeNull();
  // uploads: each name lands as its own file, served to the runtime
  expect((await put('kick', encodeURIComponent('طبلة.wav'), wav())).status).toBe(200);
  expect((await put('kick', encodeURIComponent('Kick ١.wav'), wav())).status).toBe(200);
  expect((await put('kick', encodeURIComponent('Kick ٢.wav'), wav())).status).toBe(200);
  const a = await put('kick', encodeURIComponent('🥁.wav'), wav());
  expect(a.status).toBe(200);
  expect(((await a.json()) as { added: object }).added).toEqual({ folder: 'kick', file: 'sample-1.wav' });
  expect(((await (await put('kick', encodeURIComponent('🎵.wav'), wav())).json()) as { added: object }).added).toEqual({ folder: 'kick', file: 'sample-2.wav' });
  const l = await list();
  expect(l.folders[0].files.map((f) => f.name).sort()).toEqual(['kick-١.wav', 'kick-٢.wav', 'sample-1.wav', 'sample-2.wav', 'طبلة.wav'].sort());
  const map = await mapPath();
  const h = { host: '127.0.0.1:8787', origin: 'null' };
  const json = (await (await app.request(map, { headers: h })).json()) as { kick: string[] };
  expect(json.kick).toHaveLength(5);
  const arabic = json.kick.find((x) => decodeURIComponent(x) === 'kick/طبلة.wav')!;
  expect((await app.request(map.replace('strudel.json', arabic), { headers: h })).status).toBe(200);
  // a wrong type is still 415, a path-like name 400
  expect((await put('kick', encodeURIComponent('طبلة.txt'), wav())).status).toBe(415);
});
