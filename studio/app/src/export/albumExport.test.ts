import { expect, test, vi } from 'vitest';
vi.mock('../api', () => ({ getProject: vi.fn(async () => ({ code: '', versions: [], chat: [] })) }));

import { exportAlbum, freshMp3, wholeSongExportName } from './albumExport';
import type { ExportEntry } from '../projects/api';

const entry = (name: string, at: string, kinds: ('wav' | 'mp3' | 'small')[] = ['wav', 'mp3']): ExportEntry =>
  ({ name, createdAt: at, durationSec: 10, files: kinds.map((k) => ({ kind: k, file: `${name}${k === 'small' ? '-small.mp3' : `.${k}`}`, bytes: 1 })) });

test("the whole song's export is named as the server names it (a slug of the song's id)", () => {
  expect(wholeSongExportName('night-drive')).toBe('night-drive');
  expect(wholeSongExportName('Ünïcode Song!')).toBe('unicode-song');
  expect(wholeSongExportName('ليل')).toBe('ليل');
  expect(wholeSongExportName('!!!')).toBe('song');
});

test('an MP3 is reused only when it is the whole song and made after the last save', () => {
  const song = { id: 'night', updatedAt: '2026-10-24T10:00:00.000Z' };
  expect(freshMp3(song, [entry('night', '2026-10-24T11:00:00.000Z')])).toBe('night.mp3');
  expect(freshMp3(song, [entry('night', '2026-10-24T09:00:00.000Z')])).toBeNull();               // older than the song
  expect(freshMp3(song, [entry('night-section-1-intro', '2026-10-24T11:00:00.000Z')])).toBeNull();   // a section only
  expect(freshMp3(song, [entry('night', '2026-10-24T11:00:00.000Z', ['wav'])])).toBeNull();     // no MP3
  expect(freshMp3(song, [])).toBeNull();
});

test('exports each song in turn (reusing fresh ones), says how far it is, then zips the MP3s named after the songs', async () => {
  const songs = [
    { id: 'a', name: 'Alpha', updatedAt: '2026-10-24T10:00:00.000Z' },
    { id: 'b', name: 'Bravo', updatedAt: '2026-10-24T10:00:00.000Z' },
  ];
  const render = vi.fn(async () => {});
  const progress: string[] = [];
  const r = await exportAlbum(songs, {
    listExports: async (id) => (id === 'a' ? [entry('a', '2026-10-24T12:00:00.000Z')] : render.mock.calls.length ? [entry('b', '2026-10-24T13:00:00.000Z')] : []),
    render,
    fetchFile: async (id, file) => new TextEncoder().encode(`${id}:${file}`),
    onProgress: (p) => progress.push(p.stage === 'song' ? `${p.done + 1} of ${p.total} ${p.name}` : p.stage),
  });
  expect(render).toHaveBeenCalledTimes(1);
  expect(render).toHaveBeenCalledWith(songs[1]);
  expect(progress).toEqual(['1 of 2 Alpha', '2 of 2 Bravo', 'zip']);
  expect(r.reused).toBe(1);
  expect(r.files.map((f) => f.name)).toEqual(['Alpha.mp3', 'Bravo.mp3']);
  expect(new TextDecoder().decode(r.files[1].data)).toBe('b:b.mp3');
  expect(r.blob.type).toBe('application/zip');
});

test('a song that fails stops the album with its name', async () => {
  await expect(exportAlbum([{ id: 'a', name: 'Alpha', updatedAt: '2026-10-24T10:00:00.000Z' }], {
    listExports: async () => [], render: async () => { throw new Error('a sound is missing'); }, fetchFile: async () => new Uint8Array(),
  })).rejects.toThrow('Alpha: a sound is missing');
});

test('the reuse check reads the saved time from the server, not the cached list', async () => {
  const songs = [{ id: 'a', name: 'Alpha', updatedAt: '2026-10-24T10:00:00.000Z' }];   // stale: saved again at 12:00
  const render = vi.fn(async (_s: unknown) => {});
  let rendered = false;
  const r = await exportAlbum(songs, {
    listExports: async () => [entry('a', rendered ? '2026-10-24T13:00:00.000Z' : '2026-10-24T11:00:00.000Z')],
    savedAt: async () => '2026-10-24T12:00:00.000Z',
    render: async (s) => { rendered = true; await render(s); },
    fetchFile: async (id, file) => new TextEncoder().encode(`${id}:${file}`),
  });
  expect(render).toHaveBeenCalledTimes(1);   // the 11:00 MP3 is older than the 12:00 save
  expect(r.reused).toBe(0);
});
