// What ▶ plays for a palette pick: a short loop at the album's tempo. A kit plays a basic groove on its own
// pieces; a sound plays a two-chord phrase over the album's chosen kit (so it is heard in context).
import type { PaletteRole } from '@shawarma/shared';

const q = (name: string) => JSON.stringify(name);

const ORDER = ['bd', 'sd', 'hh', 'oh', 'cp', 'rim', 'lt', 'mt', 'ht', 'cr', 'rd', 'cb', 'sh', 'perc'];
const rank = (p: string) => { const i = ORDER.indexOf(p); return i < 0 ? ORDER.length : i; };

/** The pieces a kit role plays now: the chosen kit with its swaps, in drum-machine order. */
export function kitPieces(r: PaletteRole): Record<string, string> {
  const all = { ...(r.options[r.chosen]?.pieces ?? {}), ...(r.swaps ?? {}) };
  return Object.fromEntries(Object.entries(all).sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b)));
}

function groove(p: Record<string, string>): string | null {
  const names = Object.values(p);
  if (!names.length) return null;
  if (p.bd && (p.sd || p.cp) && p.hh) {
    return `stack(s(${q(`${p.bd} ~ ~ ${p.bd} ~ ~ ${p.bd} ~`)}), s(${q(`~ ${p.sd ?? p.cp}`)}), s(${q(`${p.hh}*8`)}).gain(.6))`;
  }
  return `s(${q(names.slice(0, 8).join(' '))})`;
}

/** Code that plays role `r` with option `i` (a kit's swaps apply to its chosen option only). */
export function auditionCode(roles: PaletteRole[], r: PaletteRole, i: number): string | null {
  const head = 'setcpm(30)\n';
  if (r.kind === 'kit') {
    const pieces = i === r.chosen ? kitPieces(r) : r.options[i]?.pieces ?? {};
    const g = groove(pieces);
    return g ? head + g : null;
  }
  const sound = r.options[i]?.sound;
  if (!sound) return null;
  const phrase = `note("<[c3,eb3,g3] [ab2,c3,eb3]>").s(${q(sound)}).gain(.5)`;
  const kit = roles.find((x) => x.kind === 'kit' && x.id !== r.id);
  const g = kit ? groove(kitPieces(kit)) : null;
  return head + (g ? `stack(${g}.gain(.5), ${phrase})` : phrase);
}

/** A piece's alternatives: the same piece in the role's other kits ("sd" from the 909 for an 808 kit). */
export function pieceChoices(r: PaletteRole, piece: string): string[] {
  const out = new Set<string>();
  for (const o of r.options) { const n = o.pieces?.[piece]; if (n) out.add(n); }
  return [...out];
}
