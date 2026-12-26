// An album's sound palette: the person describes the album's sound once; Shawarma fills every role it needs (a drum
// kit, percussion, bass, lead, pads, FX…) with one pick and a few alternatives; the person cycles each role, keeps
// what they like, and can swap single pieces of a kit. Tracks in the album build with it (projectNote). Picks come
// only from sounds that can play (the check service's list): kits are found in that list (a family like 808_bd,
// 808_sd… is one kit), sounds are named as they are.
import { randomUUID } from 'node:crypto';
import type { StreamClient } from '../ai/agent';

export const PALETTE_MODEL = 'claude-haiku-5-5';
const TIMEOUT_MS = 20_000;
export const PALETTE_LIMITS = { roles: 12, options: 5, description: 2000, steer: 300, name: 40 } as const;

export interface PaletteOption {
  /** What the person sees: "808 kit", "Warm sub bass". */
  label: string;
  /** A kit: its name (the family's prefix) and pieces; a sound: its name. */
  kit?: string;
  pieces?: Record<string, string>;
  sound?: string;
}
export interface PaletteRole {
  id: string;
  name: string;
  kind: 'kit' | 'sound';
  options: PaletteOption[];
  /** Which option is picked. */
  chosen: number;
  /** Kept: a new suggestion for the album leaves it as it is. */
  kept: boolean;
  /** A kit with some pieces swapped: piece -> sound name. */
  swaps?: Record<string, string>;
}
export interface Palette { description: string; roles: PaletteRole[] }
export const EMPTY_PALETTE: Palette = { description: '', roles: [] };

/** Drum-machine order for a kit's pieces; others follow by name. */
const PIECE_ORDER = ['bd', 'sd', 'hh', 'oh', 'cp', 'rim', 'lt', 'mt', 'ht', 'cr', 'rd', 'cb', 'sh', 'perc'];
const NOT_KITS = new Set(['gm']);
const pieceRank = (p: string) => { const i = PIECE_ORDER.indexOf(p); return i < 0 ? PIECE_ORDER.length : i; };

export interface Catalogue {
  kits: Map<string, Record<string, string>>;
  /** Every playable name that is not a kit piece. */
  sounds: string[];
  all: Set<string>;
}

/** Kits and sounds out of the list of names that play: `<kit>_<piece>` families of 2 to 16 become kits. */
export function catalogue(names: Iterable<string>): Catalogue {
  const all = new Set(names);
  const groups = new Map<string, string[]>();
  for (const n of all) {
    const m = /^([a-z0-9]+)_([a-z0-9]+)$/i.exec(n);
    if (!m || NOT_KITS.has(m[1].toLowerCase())) continue;
    (groups.get(m[1]) ?? groups.set(m[1], []).get(m[1])!).push(n);
  }
  const kits = new Map<string, Record<string, string>>();
  const inKit = new Set<string>();
  for (const [kit, members] of groups) {
    if (members.length < 2 || members.length > 16) continue;
    const pieces: Record<string, string> = {};
    const order = (p: string) => { const i = PIECE_ORDER.indexOf(p); return i < 0 ? PIECE_ORDER.length : i; };
    for (const n of members.sort((a, b) => order(a.slice(kit.length + 1)) - order(b.slice(kit.length + 1)) || a.localeCompare(b))) {
      pieces[n.slice(kit.length + 1)] = n;
      inKit.add(n);
    }
    kits.set(kit, pieces);
  }
  return { kits, sounds: [...all].filter((n) => !inKit.has(n)).sort(), all };
}

export const PALETTE_SYSTEM = `You choose the sounds for a music album in Shawarma, a music app where tracks are written as code.
The person describes the album's sound. Fill the ROLES the album needs, in the order a producer would set them up:
a drum kit almost always, then what the description implies (percussion for Gulf, Arabic or Latin music, bass, lead,
pads, keys, FX, vocals...). 4 to 8 roles. For each role give 3 to 5 picks, best first, all different in character.
Pick ONLY from the KITS (for kind "kit", give the kit's name) and SOUNDS (for kind "sound", give the exact name) listed.
Label each pick in 2 to 5 plain words a musician would say ("Punchy 909 kit", "Dark analog bass"), never the raw name alone.
Respect what the description rules out ("no piano").`;

const PALETTE_TOOL = {
  name: 'palette',
  description: 'The roles of the album and the picks for each.',
  input_schema: {
    type: 'object',
    properties: {
      roles: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'The role, 1 to 3 words: "Drum kit", "Bass", "Lead", "Pads", "Percussion", "FX"' },
            kind: { type: 'string', enum: ['kit', 'sound'] },
            picks: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, label: { type: 'string' } }, required: ['name', 'label'] } },
          },
          required: ['name', 'kind', 'picks'],
        },
      },
    },
    required: ['roles'],
  },
};

function catalogueText(c: Catalogue): string {
  const kits = [...c.kits].map(([k, p]) => `${k} (${Object.keys(p).join(' ')})`).join('; ');
  return `KITS: ${kits}\nSOUNDS: ${c.sounds.join(', ')}`;
}

/** Turns the model's picks into options, dropping anything that does not play. */
function toOptions(kind: 'kit' | 'sound', picks: unknown, c: Catalogue): PaletteOption[] {
  const out: PaletteOption[] = [];
  const seen = new Set<string>();
  for (const p of Array.isArray(picks) ? picks : []) {
    const name = typeof p?.name === 'string' ? p.name.trim() : '';
    const label = typeof p?.label === 'string' && p.label.trim() ? p.label.trim().slice(0, 60) : name;
    if (!name || seen.has(name)) continue;
    if (kind === 'kit' && c.kits.has(name)) out.push({ label, kit: name, pieces: { ...c.kits.get(name)! } });
    else if (kind === 'sound' && c.all.has(name)) out.push({ label, sound: name });
    else continue;
    seen.add(name);
    if (out.length >= PALETTE_LIMITS.options) break;
  }
  return out;
}

export interface SuggestResult<T> { value: T; usage: any | null }

async function ask(client: StreamClient, user: string, c: Catalogue, signal?: AbortSignal): Promise<{ roles: any[]; usage: any | null }> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const msg = await client.stream({
    model: PALETTE_MODEL,
    max_tokens: 2000,
    system: [{ type: 'text', text: `${PALETTE_SYSTEM}\n\n${catalogueText(c)}`, cache_control: { type: 'ephemeral' } }],
    tools: [PALETTE_TOOL],
    tool_choice: { type: 'auto' },
    messages: [{ role: 'user', content: `${user}\nCall the palette tool.` }],
  }, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout }).finalMessage();
  const input = (msg?.content ?? []).find((b: any) => b?.type === 'tool_use' && b.name === 'palette')?.input ?? {};
  return { roles: Array.isArray(input.roles) ? input.roles : [], usage: msg?.usage ?? null };
}

/**
 * A palette for `description`. Kept roles stay as they are (and are named to the model, so it does not
 * suggest them again); every other role is new.
 */
export async function suggestPalette(client: StreamClient, description: string, current: Palette, c: Catalogue, signal?: AbortSignal): Promise<SuggestResult<Palette>> {
  const kept = current.roles.filter((r) => r.kept);
  const user = `Album: ${description.slice(0, PALETTE_LIMITS.description)}${kept.length ? `\nAlready decided (do not repeat these roles): ${kept.map((r) => r.name).join(', ')}` : ''}`;
  const { roles, usage } = await ask(client, user, c, signal);
  const fresh: PaletteRole[] = [];
  for (const r of roles) {
    const kind = r?.kind === 'kit' ? 'kit' : 'sound';
    const name = typeof r?.name === 'string' ? r.name.trim().slice(0, PALETTE_LIMITS.name) : '';
    if (!name || kept.some((k) => k.name.toLowerCase() === name.toLowerCase())) continue;
    const options = toOptions(kind, r.picks, c);
    if (!options.length) continue;
    fresh.push({ id: randomUUID(), name, kind, options, chosen: 0, kept: false });
  }
  return { value: { description: description.slice(0, PALETTE_LIMITS.description), roles: [...kept, ...fresh].slice(0, PALETTE_LIMITS.roles) }, usage };
}

/** New picks for one role (a steer like "drier"), or for a role being added by name. */
export async function suggestRole(client: StreamClient, palette: Palette, role: { name: string; kind?: 'kit' | 'sound'; steer?: string; tried?: string[] }, c: Catalogue, signal?: AbortSignal): Promise<SuggestResult<PaletteOption[]>> {
  const user = [
    `Album: ${palette.description || '(not described)'}`,
    `Only this role: ${role.name}${role.kind ? ` (kind "${role.kind}")` : ''}.`,
    role.steer ? `The person wants: ${role.steer.slice(0, PALETTE_LIMITS.steer)}` : '',
    role.tried?.length ? `Already offered (give different ones): ${role.tried.join(', ')}` : '',
  ].filter(Boolean).join('\n');
  const { roles, usage } = await ask(client, user, c, signal);
  const r = roles[0];
  const kind = role.kind ?? (r?.kind === 'kit' ? 'kit' : 'sound');
  return { value: r ? toOptions(kind, r.picks, c) : [], usage };
}

/** The sound names a role has picked: a kit's pieces (with its swaps), or the one sound. */
export function roleSounds(r: PaletteRole): Record<string, string> | string | null {
  const o = r.options[r.chosen];
  if (!o) return null;
  if (r.kind === 'kit') {
    // stored as JSON the pieces come back in any order: drum-machine order again
    const all = { ...(o.pieces ?? {}), ...(r.swaps ?? {}) };
    return Object.fromEntries(Object.entries(all).sort(([a], [b]) => pieceRank(a) - pieceRank(b) || a.localeCompare(b)));
  }
  return o.sound ?? null;
}

/** The palette in words for the assistant's request. */
export function paletteText(p: Palette): string | null {
  const lines = p.roles.map((r) => {
    const s = roleSounds(r);
    if (!s) return null;
    if (typeof s === 'string') return `${r.name}: ${s}`;
    return `${r.name}: ${Object.entries(s).map(([piece, name]) => `${piece} ${name}`).join(', ')}`;
  }).filter(Boolean);
  return lines.length ? lines.join('\n') : null;
}

/** Checks a palette the browser sends back (choices, keeps, swaps, removed roles) against what was offered. */
export function applyEdits(stored: Palette, edits: { roles: { id: string; chosen: number; kept: boolean; swaps?: Record<string, string> }[] }, c: Catalogue): Palette {
  const byId = new Map(stored.roles.map((r) => [r.id, r]));
  const roles: PaletteRole[] = [];
  for (const e of edits.roles) {
    const r = byId.get(e.id);
    if (!r) continue;
    const chosen = Number.isInteger(e.chosen) && e.chosen >= 0 && e.chosen < r.options.length ? e.chosen : r.chosen;
    const swaps = r.kind === 'kit' && e.swaps
      ? Object.fromEntries(Object.entries(e.swaps).filter(([piece, name]) => /^[a-z0-9]+$/i.test(piece) && c.all.has(name)).slice(0, 16))
      : undefined;
    roles.push({ ...r, chosen, kept: Boolean(e.kept), ...(swaps && Object.keys(swaps).length ? { swaps } : { swaps: undefined }) });
  }
  return { description: stored.description, roles };
}
