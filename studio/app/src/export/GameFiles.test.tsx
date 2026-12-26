// "For games" (GameFiles.tsx): what the card says in each state, in both languages.
import { renderToStaticMarkup } from 'react-dom/server';
import { gameScenes } from '@shawarma/shared';
import { afterEach, expect, test } from 'vitest';
import { registerCatalogue, setLang, t } from '../i18n';
import { ar } from '../i18n/ar';
import { GameCardBody, GameSheetBody, gameRows } from './GameFiles';
import type { GameManifest, PackView } from './partsApi';
import type { Pack } from './PartsPack';

registerCatalogue('ar', ar);
afterEach(() => setLang('en'));

const track = (name: string, title: string, once = false) => ({ name, title, bars: 8, seconds: 16, frames: 768_000, once });
const GAME: GameManifest = { bpm: 104, key: 'A minor', tracks: [track('menu', 'Menu'), track('level', 'Level'), track('boss', 'Boss')], intro: { bars: 4, seconds: 9 }, layers: true, stingers: true };
const view = (o: Partial<PackView> = {}): PackView => ({ available: true, allowed: true, files: [], tooMany: null, maxParts: 12, maxSeconds: 180, pack: null, ...o });
const done = (game: GameManifest = GAME, current = true) => ({ id: 'pk', status: 'done', step: 8, steps: 8, current, createdAt: '', file: 'x-game-files.zip', bytes: 12 * 1024 * 1024, url: '/z', manifest: { files: [], game } }) as unknown as PackView['pack'];
const pack = (v: PackView): Pack => ({ view: v, error: '', asking: false, busy: v.pack?.status === 'running', request: async () => {}, remove: async () => {}, reload: async () => {} });
const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const card = (v: PackView, scenes = false) => text(renderToStaticMarkup(<GameCardBody pack={pack(v)} projectId="x" onWall={() => {}} onAsk={() => {}} scenes={scenes} theme={{ sceneNames: scenes ? ['Tavern', 'Win'] : [], others: [{ id: 'river', name: 'River' }], make: async () => ({ ok: true }) }} />));

test('before: what the files are and one button; Free sees the same with Pro, and no asks to the chat', () => {
  expect(card(view())).toMatch(/For games .*Get the game files Repeats Whole bars.*Three levels.*Short sounds.*Hear an example One theme, a whole game A new track with .*stays as it is\. Melody from This track River Make a game set$/);
  const free = card(view({ allowed: false }));
  expect(free).toContain('For games Pro');
  expect(free).not.toContain('Make a game set');
});

test('while they are made: how far, and Stop', () => {
  const t_ = card(view({ pack: { id: 'pk', status: 'running', step: 2, steps: 8, current: true, createdAt: '' } }));
  expect(t_).toContain('Making the files: 3 of 8');
  expect(t_).toContain('Stop');
});

test('made: this track\'s own music, speed and key, and the zip; Arabic too', () => {
  expect(card(view({ pack: done() }))).toMatch(/Download the zip · 12\.0 MB.*Menu, Level, Boss, and an intro.*104 BPM, A minor/);
  setLang('ar');
  expect(card(view({ pack: done() }))).toMatch(/للألعاب.*القائمة، المرحلة، الوحش الأخير، ومعها مقدمة.*السرعة 104، والمقام A minor/);
});

test('too few parts: it says so and offers to ask the chat; a set of scenes has no levels to miss', () => {
  const few = card(view({ pack: done({ ...GAME, layers: false, intro: null, tracks: [track('loop', 'The loop')] }) }));
  expect(few).toContain('too few parts');
  expect(few).toContain('Ask for more parts');
  expect(few).not.toContain('Calm, tense');
  const set = card(view({ pack: done({ ...GAME, layers: false, tracks: [track('tavern', 'Tavern'), track('win', 'Win', true)] }) }), true);
  expect(set).toContain('Tavern, Win');
  expect(set).not.toMatch(/too few/);
  // a set can take its one theme from any of its scenes
  expect(set).toContain('Melody from This track: Tavern This track: Win River Make a game set');
});

test('files from before the engine scripts: no engines line, and why to make them again; new ones have it', () => {
  const old = card(view({ pack: { ...done(GAME, false)!, oldFiles: true } }));
  expect(old).toMatch(/Make them again.*now have scripts for Godot and Unity/);
  expect(old).not.toMatch(/earlier version|FMOD/);
  expect(card(view({ pack: done({ ...GAME, stem: 'tavern_night' }) }))).toMatch(/Game engines Scripts for Godot and Unity, a tempo sheet for FMOD and Wwise/);
});

test('an older version: it can be made again', () => {
  expect(card(view({ pack: done(GAME, false) }))).toMatch(/Make them again.*earlier version/);
});

test('the scenes the set asks for play once where they should, in both languages', () => {
  for (const [l, once] of [['en', ['Win', 'Lose']], ['ar', ['الفوز', 'الخسارة']]] as const) {
    setLang(l);
    const names = (['menu', 'level', 'boss', 'win', 'lose'] as const).map((n) => t(`studio.game.name.${n}`));
    for (const n of names) expect(t('studio.game.setWords').toLowerCase()).toContain(n.toLowerCase());
    const code = `const a = s("bd")\narrange(\n${names.map((n) => `  [2, a], // scene: ${n} - x`).join('\n')}\n)`;
    expect(gameScenes(code).filter((s) => s.once).map((s) => s.title)).toEqual([...once]);
  }
});

test('the sheet: the track\'s name in the words, its button at the foot', () => {
  const html = renderToStaticMarkup(<GameSheetBody pack={pack(view())} name="Tavern night" phone projectId="x" onWall={() => {}} onClose={() => {}} scenes={false} />);
  expect(text(html)).toContain('Tavern night as music that repeats');
  expect(html).toMatch(/parts-sheet-foot"><button/);
  expect(gameRows(view())).toHaveLength(6);
});
