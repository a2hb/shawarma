// Words the dashboard shows in place of the code's names: a sound's id ("gm_choir_aahs") is never shown to the owner.

const SOUND_WORDS: Record<string, string> = {
  choir_aahs: 'a choir sound', voice_oohs: 'a voice sound', synth_voice: 'a synth voice', synth_choir: 'a synth choir',
  bd: 'a kick drum', sd: 'a snare', hh: 'a hi-hat', oh: 'an open hi-hat', cp: 'a clap', rim: 'a rim shot', cr: 'a crash cymbal', rd: 'a ride cymbal',
  lt: 'a low tom', mt: 'a mid tom', ht: 'a high tom', cb: 'a cowbell', sh: 'a shaker', tb: 'a tambourine', perc: 'a percussion sound',
  sawtooth: 'a saw synth', square: 'a square synth', triangle: 'a soft synth', sine: 'a pure tone', supersaw: 'a big synth',
};

/**
 * A sound's id in plain words: "gm_choir_aahs" → "a choir sound", "bd" → "a kick drum", "gm_acoustic_grand_piano" →
 * "acoustic grand piano", "RolandTR808_hh" → "a hi-hat". Words a person typed ("oud") stay as they are.
 */
export function soundName(id: string): string {
  const raw = id.trim();
  if (!raw) return 'a sound';
  // a drum machine's bank before the sound ("RolandTR808_bd"): the sound is what matters
  const bank = /^[A-Za-z]+\d+[A-Za-z0-9]*_([a-z]+)$/.exec(raw);
  const key = (bank ? bank[1] : raw).replace(/^gm_/, '').toLowerCase();
  if (SOUND_WORDS[key]) return SOUND_WORDS[key];
  if (!/[_\d]/.test(key) && !/^gm_/.test(raw)) return raw;
  const words = key.replace(/_?\d+$/, '').split(/[_-]+/).filter(Boolean).join(' ');
  return words || 'a sound';
}

/** A list of sound ids in words, joined ("a choir sound, a kick drum"). */
export const soundNames = (ids: readonly string[]) => ids.map(soundName).join(', ');
