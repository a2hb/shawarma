// Download album (ZIP): one MP3 per song. Each song is exported in turn the usual way (rendered in the browser,
// uploaded, made into WAV and MP3 by the server, kept in that song's Exports), except songs whose whole-song MP3
// is newer than their last save: those are reused. The MP3s are then fetched (the owner's own, signed in) and
// put in one ZIP in the browser, named after the album. Nothing is made public and the server keeps no ZIP.
import { getProject } from '../api';
import type { ExportEntry } from '../projects/api';
import { zipEntryNames, zipStore } from './zip';
import { appErrorText } from '../songs/pageError';

export interface AlbumSong { id: string; name: string; updatedAt: string }

/** The server's name for a whole-song export (server/src/http/exports.ts defaultExportName: a slug of the id). */
export function wholeSongExportName(projectId: string): string {
  const slug = projectId.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/, '');
  return /^(?!.*\.\.)(?!.*\.$)[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,99}$/u.test(slug) ? slug : 'song';
}

/** The whole song's MP3 when it was made after the song was last saved (so it is the song as it is), else null. */
export function freshMp3(song: { id: string; updatedAt: string }, exports: ExportEntry[]): string | null {
  const e = exports.find((x) => x.name === wholeSongExportName(song.id));
  const mp3 = e?.files.find((f) => f.kind === 'mp3');
  return e && mp3 && e.createdAt >= song.updatedAt ? mp3.file : null;
}

/** The time of the song's newest saved version, from the server. */
async function lastSaved(id: string): Promise<string | null> {
  const { versions } = await getProject(id);
  return versions.reduce<string | null>((t, v) => (t === null || v.createdAt > t ? v.createdAt : t), null);
}

export type AlbumProgress = { stage: 'song'; done: number; total: number; name: string; reused: boolean } | { stage: 'zip' };

export async function exportAlbum(songs: AlbumSong[], deps: {
  listExports(id: string): Promise<ExportEntry[]>;
  /** When the song was last saved, read again from the server (the cached list goes stale after a save). */
  savedAt?(id: string): Promise<string | null>;
  /** Exports one song (its saved code) as WAV and MP3 into its own Exports. */
  render(song: AlbumSong): Promise<void>;
  fetchFile(id: string, file: string): Promise<Uint8Array>;
  onProgress?(p: AlbumProgress): void;
}): Promise<{ blob: Blob; files: { name: string; data: Uint8Array }[]; reused: number }> {
  const names = zipEntryNames(songs.map((s) => s.name), 'mp3');
  const files: { name: string; data: Uint8Array }[] = [];
  let reused = 0;
  for (const [i, song] of songs.entries()) {
    try {
      const savedAt = await (deps.savedAt ?? lastSaved)(song.id);
      let file = freshMp3({ ...song, updatedAt: savedAt && savedAt > song.updatedAt ? savedAt : song.updatedAt }, await deps.listExports(song.id));
      deps.onProgress?.({ stage: 'song', done: i, total: songs.length, name: song.name, reused: Boolean(file) });
      if (file) reused++;
      else {
        await deps.render(song);
        file = freshMp3({ ...song, updatedAt: '' }, await deps.listExports(song.id));
        if (!file) throw new Error('its MP3 is missing after the export');
      }
      files.push({ name: names[i], data: await deps.fetchFile(song.id, file) });
    } catch (e) {
      if ((e as { code?: string }).code === 'pro_export') throw e;   // the plan: the upgrade prompt, not a song's failure
      throw new Error(`${song.name}: ${appErrorText(e)}`);
    }
  }
  deps.onProgress?.({ stage: 'zip' });
  return { blob: zipStore(files), files, reused };
}
