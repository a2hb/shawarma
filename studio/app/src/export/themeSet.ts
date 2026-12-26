// "One theme, a whole game" in the app: the melody's notes are read in the song runtime and the set is written by rule
// (shared themeSet.ts). Nothing is sent to a model.
import { findScenes, type NoteRow, roleOf, SET_ROLES, type SetScene, type SongMap, themeSet, type ThemeSet, tuneRange } from '@shawarma/shared';
import { lang, t } from '../i18n';
import { getRuntime } from '../runtime/client';

/** The scenes the new set gets: this track's own when it is a set, else the usual five in the page's language. */
export function setScenes(code: string): SetScene[] {
  const own = findScenes(code);
  if (own.length) return own.map((s) => ({ name: s.name, role: roleOf(s.name), ...(s.hint ? { hint: s.hint } : {}) }));
  return SET_ROLES.map((s) => ({ name: t(`studio.game.name.${s.role}`), role: s.role, ...(lang() === 'en' ? { hint: s.hint } : {}) }));
}

/** `code`: the track the melody comes from, `scene`: which of its scenes, `scenes`: what the new set is made of. */
export async function makeThemeSet(o: { code: string; name: string; scene?: number; scenes: SetScene[]; map: SongMap | null }): Promise<ThemeSet> {
  const at = tuneRange(o.code, o.scene);
  if (!at) return { ok: false, reason: 'no-scene' };
  // a track shorter than the 32 bars looked at is read once through
  const to = o.map ? Math.min(at.to, Math.max(at.from + 1, Math.ceil(o.map.totalCycles))) : at.to;
  const r = await getRuntime().request({ type: 'noteFacts', code: o.code, begin: at.from, end: to });
  const rows = r.notes.map((n): NoteRow => [n[0], n[1], n[3], n[4], n[5]]);
  return themeSet({ code: o.code, rows, from: at.from, to, cps: at.cps ?? r.cps, scenes: o.scenes, title: o.name });
}
