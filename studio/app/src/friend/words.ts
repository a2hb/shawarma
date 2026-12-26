// What a friend's version changed, in words, for the maker's card ("Pass the track"). A version made by taps says
// exactly what was tapped; one made by a change in words names the parts that differ. The friend's own words are
// never shown.
import { partChanges, songParts, tapControls } from '@shawarma/shared';
import type { FriendVersion } from '../api';
import { partNames } from '../player/partName';
import { tapWords } from '../songs/tapWords';
import { t } from '../i18n';

export interface FriendWords {
  /** One phrase per change, for the card's list. */
  long: string[];
  /** The same, short, on one line. */
  short: string[];
  /** The version's tempo, in BPM. */
  bpm: number;
}

/** Spacing aside, the same track. */
const same = (a: string, b: string) => a.replace(/\s+/g, '') === b.replace(/\s+/g, '');

/**
 * The maker's track changed since it was shared: the friend's version was built on the shared one, so "Keep theirs"
 * would put a version in place that does not hold what the maker did since. `present`: the maker's track now.
 */
export const changedSinceShare = (v: Pick<FriendVersion, 'baseCode'>, present: string): boolean => !same(v.baseCode, present);

/**
 * `present`: the maker's track as it is now. When it is not the shared track any more, the words say what keeping
 * the friend's version would change in the PRESENT track (the parts that differ), not what the friend tapped.
 */
export function friendWords(v0: FriendVersion, present?: string): FriendWords {
  const v: FriendVersion = present !== undefined && changedSinceShare(v0, present) ? { ...v0, baseCode: present, taps: null } : v0;
  const tempo = tapControls(v.code).tempo;
  const bpm = tempo.bpm;
  // a tempo the code works out for itself is not known here: it is not said
  const known = tempo.max > tempo.min && tapControls(v.baseCode).tempo.max > tapControls(v.baseCode).tempo.min;
  if (v.taps) {
    const w = tapWords(v.baseCode, v.taps);
    return { long: w.long, short: [...w.parts, t('chat.pass.bpm', { bpm: w.bpm })], bpm: w.bpm };
  }
  const c = partChanges(v.baseCode, v.code);
  const now = songParts(v.code);
  const names = partNames(now);
  const named = (set: Set<string>) => now.flatMap((p, i) => (set.has(p.name) ? [names[i].sound.toLocaleLowerCase()] : []));
  const was = tapControls(v.baseCode).tempo.bpm;
  const long = [
    ...named(c.added).map((name) => t('chat.pass.change.added', { name })),
    ...named(c.changed).map((name) => t('chat.pass.change.changed', { name })),
    ...partNames(c.removed).map((n) => t('chat.pass.change.removed', { name: n.sound.toLocaleLowerCase() })),
    ...(known && bpm !== was ? [t(bpm > was ? 'chat.pass.change.fasterBpm' : 'chat.pass.change.slowerBpm', { to: bpm, from: was })] : []),
  ];
  const list = long.length ? long : [t('chat.pass.change.some')];
  return { long: list, short: [...list.filter((_, i) => i < 2), ...(!known || bpm !== was ? [] : [t('chat.pass.bpm', { bpm })])], bpm };
}
