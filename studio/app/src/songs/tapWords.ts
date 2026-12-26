// The words for a friend's taps ("Pass the track"): a sound's name as a person reads it, and what a set of taps
// changes ("oud in place of guitar", "flute off", "faster"). Used by the friend's page and by the maker's card.
import { tapControls, tapsChange, type TapControls, type Taps } from '@shawarma/shared';
import { partName, partNames } from '../player/partName';
import { t, type MessageKey } from '../i18n';

const SOUND_KEYS: Record<string, MessageKey> = {
  piano: 'studio.part.piano', oud: 'studio.part.oud', gm_acoustic_guitar_nylon: 'studio.part.guitar', gm_flute: 'studio.part.flute',
  gm_string_ensemble_1: 'studio.part.strings', gm_vibraphone: 'chat.pass.sound.vibraphone', triangle: 'studio.part.softSynth',
  sawtooth: 'studio.part.sawSynth', square: 'studio.part.squareSynth',
  sine: 'studio.part.sine', supersaw: 'studio.part.supersaw', ney: 'studio.part.ney', gm_choir_aahs: 'studio.part.choir', gm_drawbar_organ: 'studio.part.organ',
  gm_pad_warm: 'studio.part.pad', gm_acoustic_bass: 'studio.sound.acousticBass', gm_electric_bass_finger: 'studio.sound.electricBass',
  gm_slap_bass_1: 'studio.sound.slapBass', gm_synth_bass_1: 'studio.sound.synthBass', gm_cello: 'studio.sound.cello', gm_epiano1: 'studio.sound.electricPiano',
  gm_violin: 'studio.sound.violin', gm_trumpet: 'studio.sound.trumpet', gm_marimba: 'studio.sound.marimba', hand: 'studio.sound.handDrums',
  kit: 'chat.pass.sound.kit', kit808: 'chat.pass.sound.kit808', kit909: 'chat.pass.sound.kit909',
};

/** A sound or drum kit of the swap list, in the page's language; a sound outside the list by its code name's words. */
export const soundLabel = (id: string): string => (SOUND_KEYS[id] ? t(SOUND_KEYS[id]) : partName({ name: id }).sound);

/** The names of the track's parts as the rows show them, by part id. */
export function rowNames(controls: TapControls): Map<string, string> {
  const names = partNames(controls.parts);
  return new Map(controls.parts.map((p, i) => [p.id, names[i].sound]));
}

export interface TapWords {
  /** One phrase per change, lower case, in order: swaps, parts off, tempo. */
  list: string[];
  /** The swaps and the parts off alone (the tempo is said as a number beside them). */
  parts: string[];
  /** The tempo after the taps, in BPM. */
  bpm: number;
  /** The same list with the tempo as numbers ("faster: 104 BPM (was 96)"): for the maker's card. */
  long: string[];
}

/** What `taps` change in `code` (the shared track they were made on), in words. */
export function tapWords(code: string, taps: Taps): TapWords {
  const controls = tapControls(code);
  const names = rowNames(controls);
  const c = tapsChange(code, taps);
  const lower = (s: string) => s.toLocaleLowerCase();
  const head = [
    ...c.swapped.map((s) => t('chat.pass.change.swap', { to: lower(soundLabel(s.to)), from: lower(s.from.startsWith('kit') ? soundLabel(s.from) : names.get(s.id) ?? soundLabel(s.from)) })),
    ...c.muted.map((id) => t('chat.pass.change.off', { name: lower(names.get(id) ?? '') })),
  ];
  const faster = c.tempo ? c.tempo.to > c.tempo.from : false;
  return {
    parts: head,
    list: [...head, ...(c.tempo ? [t(faster ? 'chat.pass.change.faster' : 'chat.pass.change.slower')] : [])],
    long: [...head, ...(c.tempo ? [t(faster ? 'chat.pass.change.fasterBpm' : 'chat.pass.change.slowerBpm', { to: c.tempo.to, from: c.tempo.from })] : [])],
    bpm: c.tempo?.to ?? controls.tempo.bpm,
  };
}
