// Build step (deploy/Dockerfile): downloads the sample maps the check service reads into one folder, so
// it never has to reach the internet at run time. All packs' maps (they are small), so the image works
// with either SOUND_PACKS; the hosted stack sets SOUND_PACKS=hosted.
//   tsx deploy/fetch-sample-maps.mts <folder>
import fs from 'node:fs/promises';
import path from 'node:path';
import { SAMPLE_CDN, soundPacksFor } from '../studio/shared/src/soundPacks'; // MIT

const dir = process.argv[2];
if (!dir) {
  console.error('usage: tsx deploy/fetch-sample-maps.mts <folder>');
  process.exit(2);
}
await fs.mkdir(dir, { recursive: true });
// our own kits ship in the app (studio/app/public/kits), not on the CDN: the check service reads that map from disk
for (const file of soundPacksFor('all').filter((p) => !p.bundled).map((p) => p.map)) {
  const res = await fetch(`${SAMPLE_CDN}/${file}`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  const text = await res.text();
  JSON.parse(text); // refuse a broken map now rather than at run time
  await fs.writeFile(path.join(dir, file), text);
  console.log(`${file}: ${text.length} bytes`);
}
