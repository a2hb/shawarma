// Every sound a scene of the game table can ask for, loaded before it is needed: recordings through superdough's
// sampler, instruments of the GM soundfonts by font and pitch (superdough only loads those when a note is due, and
// that note is then late or lost). Pure: the audio functions are passed in.
import { STRENGTHS, midiOf, playNote, surveyBand, type Band, type Note } from '@shawarma/shared';
import type { SampleDeps } from './sampleSlice';

export interface PreloadDeps extends SampleDeps {
  /** Loads one font at one pitch. */
  loadFont(font: string, midi: number): Promise<unknown>;
  /** superdough's choice of a variant (`n`) out of `count`. */
  indexOf(n: unknown, count: number): number;
}
export interface Wanted { key: string; load(): Promise<unknown>; /** Only the table's own octave moves ask for it: where the instrument has no such pitch, the written note plays (inReach). */ moved?: boolean }

/** The sounds these notes need, once each, in the order they are heard (a pattern gives its notes part by part: the last
 *  part of bar 1 would wait behind every later bar of the first); `loaded` (keys) are left out. */
export function soundsOf(notes: readonly Note[], band: Band, d: PreloadDeps, loaded: ReadonlySet<string> = new Set()): Wanted[] {
  const out = new Map<string, Wanted>();
  const add = (key: string, load: () => Promise<unknown>, moved: boolean) => { if (!loaded.has(key) && (!out.has(key) || (out.get(key)!.moved && !moved))) out.set(key, { key, load, ...(moved ? { moved } : {}) }); };
  const one = (v: Record<string, unknown>, moved = false) => {
    if (typeof v.s !== 'string') return;
    const s = v.bank ? `${v.bank}_${v.s}` : v.s;
    const sound = d.getSound(s) as { data?: { type?: string; samples?: unknown; fonts?: string[] } } | undefined;
    if (sound?.data?.type === 'sample') {
      try {
        const url = String(d.getSampleInfo({ ...v, s }, sound.data.samples).url).replace('#', '%23');
        if (!d.getLoadedBuffer(url)) add(url, async () => d.loadBuffer(url, s), moved);
      } catch { /* no such variant: the note stays silent when it plays, as before */ }
    } else if (sound?.data?.type === 'soundfont' && sound.data.fonts?.length) {
      const font = sound.data.fonts[d.indexOf(v.n, sound.data.fonts.length)];
      const midi = Math.round(midiOf(v) ?? 48);
      add(`${font}:${midi}`, () => d.loadFont(font, midi), moved);
    }
  };
  const seen = new Set<string>();
  for (const n of [...notes].sort((a, b) => a.bar - b.bar)) {
    const id = `${n.value.bank ?? ''}|${n.value.s}|${n.value.n ?? ''}|${midiOf(n.value) ?? ''}`;
    if (seen.has(id)) continue;
    seen.add(id);
    one(n.value);
    // the table may move a tune an octave (band.ts)
    const m = midiOf(n.value);
    if (m !== null && band.parts.size) for (const by of [-12, 12]) if (STRENGTHS.some((x) => playNote(n, band, x).length)) one({ ...n.value, freq: undefined, note: m + by }, true);
  }
  return [...out.values()];
}

/** What these bars play at one strength, as written: all a scene needs to come in whole. (All of a scene is 64 bars at
 *  every strength with the table's own moves, several times as much to download.) */
export function openingSounds(notes: readonly Note[], strength: number, d: PreloadDeps, loaded?: ReadonlySet<string>): Wanted[] {
  const plays = notes.filter(({ value: { heat } }) => !Array.isArray(heat) || (heat[0] <= strength && heat[1] >= strength));
  return soundsOf(plays, surveyBand([], 0), d, loaded).filter((w) => !w.moved);
}

/** A note the table moved an octave to a pitch the instrument does not have (`gone`): the pitch it was written at. */
export function inReach(value: Record<string, unknown>, gone: ReadonlySet<string>, d: PreloadDeps): Record<string, unknown> {
  if (!gone.size || typeof value.s !== 'string') return value;
  const fonts = (d.getSound(value.s) as { data?: { fonts?: string[] } } | undefined)?.data?.fonts;
  const midi = midiOf(value);
  if (!fonts?.length || midi === null) return value;
  const font = fonts[d.indexOf(value.n, fonts.length)];
  if (!gone.has(`${font}:${Math.round(midi)}`)) return value;
  const { freq: _f, ...rest } = value;
  return { ...rest, note: midi + (midi < 60 ? 12 : -12) };
}

/** Loads them, a few at a time. Says which failed; a moved pitch that is not there goes in `gone` instead. `waitMs`:
 *  gives up waiting (the loads go on). */
export async function loadAll(wanted: readonly Wanted[], loaded: Set<string>, waitMs = Infinity, atOnce = 8, gone?: Set<string>): Promise<{ failed: string[] }> {
  const queue = [...wanted];
  const failed: string[] = [];
  const work = async () => { for (let w = queue.shift(); w; w = queue.shift()) { try { await w.load(); loaded.add(w.key); } catch { if (w.moved && gone) { gone.add(w.key); loaded.add(w.key); } else failed.push(w.key); } } };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const all = Promise.all(Array.from({ length: Math.min(atOnce, queue.length) }, work));
  await (waitMs === Infinity ? all : Promise.race([all, new Promise<void>((r) => { timer = setTimeout(r, waitMs); })]));
  clearTimeout(timer);
  return { failed };
}
