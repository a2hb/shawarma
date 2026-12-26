// The recordings behind the guides' Listen buttons: which code gets one, how much of it is rendered, and
// where each file is. scripts/render-learn-audio.mjs renders them with the app's own offline export and
// writes audio.json; audio.test.ts fails when a clip has no file, a file is stale, or a file is orphaned.
// Plain data, no browser imports (the render script and the tests load it in Node).
import { TEMPLATES } from '../../projects/templates';
import manifest from './audio.json';
import { CHEAT_SHEET, SNIPPETS } from './snippets';
import { TEASER_SECONDS, TEASERS, teaserKey } from '../teasers';
import { MADE_SONGS } from '../made/pages';
import { TOOL_SONGS } from '../made/tools';

/** Where the files are served from (studio/app/public/learn-audio, copied into the build). */
export const AUDIO_PATH = '/learn-audio/';

/** Snippets: the first four cycles (enough for a <a b c d> pattern to come round once). */
export const SNIPPET_CYCLES = 4;
/** The "Made for" pages' songs and the tools' loops: 20 seconds. */
export const MADE_SECONDS = 20;
/** Example songs: about half a minute. */
export const EXAMPLE_SECONDS = 28;
/** Where an example's clip starts, in cycles, when its first bars would leave out its main part. */
const EXAMPLE_FROM: Record<string, number> = {
  ambient: 4,   // the bells come in at bar 8
};

export interface Clip {
  /** Key of the clip in audio.json and in the page's markup. */
  key: string;
  code: string;
  /** Render from `begin` (cycles) for `cycles` cycles, or for `seconds` at the song's own tempo. */
  begin: number;
  cycles?: number;
  seconds?: number;
}

/** Cheat-sheet row key: group id and the row's place in it, from 1. */
export const cheatKey = (group: string, index: number) => `cheat-${group}-${index + 1}`;
export const exampleKey = (templateId: string) => `example-${templateId}`;

/** Every clip the pages offer, in page order. */
export function learnClips(): Clip[] {
  return [
    ...Object.entries(SNIPPETS).map(([key, code]) => ({ key, code, begin: 0, cycles: SNIPPET_CYCLES })),
    ...CHEAT_SHEET.flatMap((g) => g.rows.map((r, i) => ({ key: cheatKey(g.id, i), code: r.run, begin: 0, cycles: SNIPPET_CYCLES }))),
    ...TEMPLATES.map((t) => ({ key: exampleKey(t.id), code: t.code, begin: EXAMPLE_FROM[t.id] ?? 0, seconds: EXAMPLE_SECONDS })),
    ...TEASERS.map((x) => ({ key: teaserKey(x.id), code: templateCode(x.id), begin: x.begin, seconds: TEASER_SECONDS })),
    // the "Made for" pages' own songs (landing/made): the key is the song's id, unless it names its own
    ...MADE_SONGS.map((m) => ({ key: m.clip ?? m.id, code: m.code, begin: m.clipFrom, seconds: m.seconds ?? MADE_SECONDS })),
    // the tools' pairs (landing/made/tools.ts): one loop each, from the start
    ...TOOL_SONGS.map((t) => ({ key: t.key, code: t.code, begin: 0, seconds: MADE_SECONDS })),
  ];
}

function templateCode(id: string): string {
  const t = TEMPLATES.find((x) => x.id === id);
  if (!t) throw new Error(`no template ${id}`);
  return t.code;
}

/** What a clip's file is made from; its hash names the file, so a changed snippet needs a new render. */
export const clipSpec = (c: Clip) => JSON.stringify({ v: 1, code: c.code, begin: c.begin, cycles: c.cycles ?? null, seconds: c.seconds ?? null });

export interface ClipFile { file: string; hash: string; seconds: number; notes?: string }
export const CLIP_FILES: Readonly<Record<string, ClipFile>> = manifest;

/** The URL of a clip's notes ([start s, end s, places in the code][]), or null. */
export function clipNotesSrc(key: string): string | null {
  const f = Object.hasOwn(CLIP_FILES, key) ? CLIP_FILES[key] : null;
  return f?.notes ? AUDIO_PATH + f.notes : null;
}

/** The URL of a clip's recording, or null when there is none. */
export function clipSrc(key: string): string | null {
  const f = Object.hasOwn(CLIP_FILES, key) ? CLIP_FILES[key] : null;
  return f ? AUDIO_PATH + f.file : null;
}
