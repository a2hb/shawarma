// A game table as the room shows it: its scenes, in order, whoever made them. Two sources give one shape: a ready
// table (table/ready), and a track whose code has scenes (shared/scenes.ts), which is a person's own table.
import { findScenes, openingStrength, sceneProgram, type EffectName, type Strength, type Theme } from '@shawarma/shared';
import { lang, t, type MessageKey } from '../i18n';
import { AMBIENCES, type AmbienceId } from './ambience/list';
import { readyTable, type EmblemId, type ReadyId } from './ready';

export type AmbLevels = Partial<Record<AmbienceId, number>>;
export interface SceneView {
  /** Its name for the runtime, the player link and what is kept: `<table>/<scene>`. */
  id: string;
  name: string;
  hint: string;
  /** What the runtime plays (shared sceneProgram). */
  code: string;
  cpm?: number;
  opens: Strength;
  amb: AmbLevels;
  emblem: EmblemId;
  /** Effects at hand while it plays (a game night's scene). */
  fx?: readonly EffectName[];
  /** The game master's own words for the scene: shown to them only. */
  note?: string;
}
export interface TableView { id: string; name: string; kind: 'ready' | 'own'; scenes: SceneView[]; themes: Theme[] }

export const readyName = (id: ReadyId) => t(`table.ready.${id}` as MessageKey);
const views = new Map<string, TableView>();
export function readyView(id: ReadyId): TableView {
  const key = `${id}|${lang()}`;
  let v = views.get(key);
  if (!v) {
    const r = readyTable(id)!;
    const marked = findScenes(r.code);
    v = { id, name: readyName(id), kind: 'ready', themes: [], scenes: r.scenes.map((s, i) => ({
      id: `${id}/${s.id}`, name: t(`table.ready.${id}.${s.id}` as MessageKey), hint: t(`table.ready.${id}.${s.id}.hint` as MessageKey),
      code: sceneProgram(r.code, marked[i]), cpm: marked[i].cpm, opens: openingStrength(marked[i]), amb: s.amb, emblem: s.emblem })) };
    views.set(key, v);
  }
  return v;
}

/** What a scene of a person's own is about, by its words: its drawing, and the ambience it opens with. */
const ABOUT: [RegExp, EmblemId, AmbLevels][] = [
  [/tavern|\binn\b|\bpub\b|\bbar\b|feast|حان[ةه]|خان\b|مقهى|وليم/i, 'mug', { crowd: 0.5, fire: 0.4 }],
  [/boss|last monster|dragon|demon|الوحش|تنين/i, 'crown', { wind: 0.3 }],
  [/chase|\brun\b|escape|مطارد|هروب|اهرب/i, 'run', {}],
  [/fight|battle|combat|ambush|brawl|\bwar\b|raid|قتال|معرك|كمين|هجوم/i, 'swords', {}],
  [/storm|thunder|\brain|عاصف|مطر|رعد/i, 'bolt', { rain: 0.6, thunder: 0.5, wind: 0.4 }],
  [/camp|\brest|\bfire|مخيم|راح[ةه]|استراح|نار/i, 'fire', { fire: 0.6, crickets: 0.4 }],
  [/\bship|\bsea|sail|ocean|harbou?r|dock|\bport\b|سفين|بحر|مينا/i, 'ship', { sea: 0.6 }],
  [/market|souk|bazaar|سوق/i, 'stall', { crowd: 0.55 }],
  [/city|town|street|مدين|شارع|حار[ةه]/i, 'house', { crowd: 0.4 }],
  [/dungeon|crypt|cave|tomb|cellar|sewer|سرداب|كهف|قبر|قبو/i, 'torch', { drips: 0.5 }],
  [/desert|dune|caravan|oasis|صحرا|قافل|واح[ةه]/i, 'camel', { wind: 0.4 }],
  [/forest|wood|jungle|swamp|غاب|أدغال/i, 'tree', { birds: 0.5 }],
  [/travel|\broad|journey|walk|mountain|سفر|طريق|رحل|جبل/i, 'peak', { wind: 0.4 }],
  [/horror|ghost|haunt|dread|creep|رعب|شبح|مسكون/i, 'ghost', { wind: 0.35 }],
  [/temple|church|ritual|shrine|معبد|طقس|ضريح/i, 'temple', {}],
  [/night|dream|mystery|puzzle|ليل|حلم|لغز|غامض/i, 'moon', { crickets: 0.4 }],
  [/treasure|gold|loot|كنز|ذهب/i, 'gem', {}],
  [/victory|triumph|dawn|morning|نصر|فوز|فجر|صباح/i, 'sun', { birds: 0.4 }],
];
export function about(words: string): { emblem: EmblemId; amb: AmbLevels } {
  const hit = ABOUT.find(([re]) => re.test(words));
  return hit ? { emblem: hit[1], amb: hit[2] } : { emblem: 'note', amb: {} };
}

/** What a person keeps for a table of their own, next to its code. */
export interface TableExtras { themes?: Theme[]; /** by scene name */ notes?: Record<string, string>; amb?: Record<string, AmbLevels> }
export function codeView(id: string, name: string, code: string, x: TableExtras = {}): TableView {
  return { id, name, kind: 'own', themes: x.themes ?? [], scenes: findScenes(code).map((s) => {
    // its name decides, its hint only when the name says nothing
    const by = about(s.name);
    const a = by.emblem === 'note' ? about(s.hint ?? '') : by;
    return { id: `${id}/${s.index}`, name: s.name, hint: s.hint ?? '', code: sceneProgram(code, s), cpm: s.cpm, opens: openingStrength(s), emblem: a.emblem, amb: x.amb?.[s.name] ?? a.amb, ...(x.notes?.[s.name] ? { note: x.notes[s.name] } : {}) };
  }) };
}
export const NO_AMB: Record<AmbienceId, number> = Object.fromEntries(AMBIENCES.map((a) => [a, 0])) as Record<AmbienceId, number>;
