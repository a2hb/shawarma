// Old builds' hashed files (dist/assets/*), kept for a while after a release. A page loaded before a release, or a
// copy stored elsewhere (TikTok saves an ad's landing page before the tap and shows that copy later), still asks for
// the chunks its own build named; without this they are gone with the old image and the page breaks. Each server
// start copies its own assets into the archive (in the shared data volume, so blue and green see the same one),
// marks them as used now, and deletes files no build has used for KEEP_DAYS. appStatic.ts answers a missing
// /assets/* from here.
import fs from 'node:fs/promises';
import path from 'node:path';

export const KEEP_DAYS = 30;

/** Copies `distDir`/assets into `archiveDir` and drops archived files unused for KEEP_DAYS; returns the counts. */
export async function archiveAssets(distDir: string, archiveDir: string, now = new Date()): Promise<{ copied: number; pruned: number }> {
  const from = path.join(distDir, 'assets');
  await fs.mkdir(archiveDir, { recursive: true });
  const own = await fs.readdir(from).catch(() => [] as string[]);
  let copied = 0;
  for (const name of own) {
    const dest = path.join(archiveDir, name);
    const there = await fs.stat(dest).catch(() => null);
    if (!there) {
      // copy then rename, so a reader never sees half a file
      const tmp = `${dest}.${process.pid}.tmp`;
      await fs.copyFile(path.join(from, name), tmp);
      await fs.rename(tmp, dest);
      copied++;
    }
    // this build uses it now: its 30 days start again
    await fs.utimes(dest, now, now);
  }
  const cutoff = now.getTime() - KEEP_DAYS * 864e5;
  let pruned = 0;
  for (const name of await fs.readdir(archiveDir)) {
    const file = path.join(archiveDir, name);
    const st = await fs.stat(file).catch(() => null);
    if (st?.isFile() && st.mtimeMs < cutoff) {
      await fs.rm(file, { force: true });
      pruned++;
    }
  }
  return { copied, pruned };
}

/** The archived file for an /assets/<name> request, or null (only plain file names, nothing outside the archive). */
export function archivedFile(archiveDir: string, urlPath: string): string | null {
  const m = /^\/assets\/([A-Za-z0-9._-]+)$/.exec(urlPath);
  if (!m || m[1].startsWith('.')) return null;
  return path.join(archiveDir, m[1]);
}
