// What a song is made of, read from its code for the featured players (landing/worlds.tsx): its named layers
// (`const drums = …`) and its parts in time (each `[bars, stack(…)], // name` line of `arrange(…)`). Plain functions,
// no browser imports.
import { lang, t } from '../i18n';
import { PART_WORDS } from './content/songParts.words';

export interface SongPart {
  /** The part's name: the comment at the end of its arrange line. */
  name: string;
  /** Its layers, in a few words ("rain, lute"). */
  short: string;
  /** How long it is, in bars (cycles). */
  bars: number;
}

/** The song's layers, in the order they are written: every `const <name> =` at the start of a line. */
export function songLayers(code: string): string[] {
  return [...code.matchAll(/^const (\w+)\s*=/gm)].map((m) => m[1]);
}

/** A layer's name (`drums`, `bass` in the code) in the page's language. */
export const layerName = (name: string): string => PART_WORDS[lang()].layers[name] ?? name;

/** The song's parts, from its `arrange(…)` lines. A song with no arrange is one loop of its layers. */
export function songParts(code: string): SongPart[] {
  // the names in the code are English; the page's language is laid over them (content/songParts.words.ts)
  const w = PART_WORDS[lang()];
  const layers = (names: string[]) => names.map((n) => w.layers[n] ?? n).join(w.comma);
  const parts = [...code.matchAll(/^\s*\[(\d+(?:\.\d+)?),\s*stack\(([^)]*)\)\],?\s*\/\/\s*(.+)$/gm)].map((m) => {
    const name = m[3].trim().replace(/^./, (c) => c.toUpperCase());
    return { bars: Number(m[1]), short: layers(m[2].split(',').map((x) => x.trim()).filter(Boolean)), name: w.names[name] ?? name };
  });
  if (parts.length) return parts;
  return [{ name: t('site.world.loop'), short: layers(songLayers(code)), bars: 1 }];
}

/** The tempo the song says it has (`// 140 BPM`, or `setcpm(90/4)`), in beats a minute; null when it does not say
 *  (a jig in 6/8 is not four beats a cycle, so setcpm alone is not a tempo). */
export function songBpm(code: string): number | null {
  const said = code.match(/(\d+(?:\.\d+)?)\s*BPM/);
  if (said) return Number(said[1]);
  const cpm = code.match(/setcpm\(\s*(\d+(?:\.\d+)?)\s*\/\s*4\s*\)/);
  return cpm ? Number(cpm[1]) : null;
}

export interface DrumRow { sound: string; name: string; steps: boolean[] }
const DRUM_NAMES: Record<string, string> = { bd: 'Kick', sd: 'Snare', cp: 'Clap', hh: 'Hi-hat', oh: 'Open hat', rim: 'Rim', lt: 'Tom',
  // the darbuka and the riq by their strokes' own names (the maqsum page explains dum and tek)
  darbuka_doum: 'Dum', darbuka_tek: 'Tek', darbuka_ka: 'Ka', darbuka_slap: 'Slap', riq_jingle: 'Riq' };
/** A drum sound's name in the page's language (the player's rows); DrumRow.name stays English (data). */
export const drumName = (sound: string): string => (Object.hasOwn(DRUM_NAMES, sound) ? t(`site.drum.${sound}` as Parameters<typeof t>[0]) : sound);

/** A drum pattern as a 16-step grid (the drum machine's pads): one row per sound, from each layer of each `s("…")`
 *  that is 16 or 8 steps (`bd ~ ~ bd …`), 8 or 16 even hits (`hh*8`), or 4 (`bd*4`). Other layers are left out. */
export function drumRows(code: string): DrumRow[] {
  const rows = new Map<string, boolean[]>();
  const hit = (sound: string, step: number) => {
    const row = rows.get(sound) ?? Array.from({ length: 16 }, () => false);
    row[step] = true;
    rows.set(sound, row);
  };
  for (const m of code.matchAll(/s\("([^"]+)"\)/g)) {
    for (const layer of m[1].split(',').map((x) => x.trim())) {
      const even = layer.match(/^(\w+)\*(4|8|16)$/);
      if (even) {
        const n = Number(even[2]);
        for (let i = 0; i < n; i++) hit(even[1], i * (16 / n));
        continue;
      }
      const steps = layer.split(/\s+/);
      if ((steps.length !== 16 && steps.length !== 8) || steps.some((x) => !/^(~|\w+)$/.test(x))) continue;
      steps.forEach((x, i) => { if (x !== '~') hit(x, i * (16 / steps.length)); });
    }
  }
  return [...rows].map(([sound, steps]) => ({ sound, name: DRUM_NAMES[sound] ?? sound, steps }));
}

/** The drum machine's grid: 16 steps, or 8 for a rhythm that is counted in eight (every hit on an eighth and at least
 *  one layer written in 8 steps, as the maqsum is), so "the fifth step" on the page is the pad with a 5 under it. */
export function drumGrid(code: string): DrumRow[] {
  const rows = drumRows(code);
  const inEight = [...code.matchAll(/s\("([^"]+)"\)/g)].some((m) => m[1].split(',').some((l) => l.trim().split(/\s+/).length === 8));
  if (!inEight || rows.some((r) => r.steps.some((on, i) => on && i % 2 === 1))) return rows;
  return rows.map((r) => ({ ...r, steps: r.steps.filter((_, i) => i % 2 === 0) }));
}
