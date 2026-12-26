import { expect, test } from 'vitest';
import { READY_SCENE_ID } from '@shawarma/shared';
import { cuesFor, matches, scenesInNotes, noteRows } from './notes';
import { READY } from '../ready';

const got = (s: string) => scenesInNotes(s).map((f) => f.ready);

test('a list of scenes, in order, with their names and what is private', () => {
  const f = scenesInNotes(`1. The Drunken Goat: the party meets Mira in the tavern. She lies about the map.
2. Forest road to the old bridge
3. Ambush! - six bandits, their leader runs at half
4. The crypt: stairs go down, traps in the second hall
5. The lich
6. Loot and the letter`);
  expect(f.map((x) => x.ready)).toEqual(['tavern/tavern', 'wilderness/path', 'wilderness/ambush', 'dungeon/halls', 'dungeon/boss', 'dungeon/gold']);
  expect(f[0]).toMatchObject({ name: 'The Drunken Goat', note: 'the party meets Mira in the tavern. She lies about the map.', guess: false });
  expect(f[2].name).toBe('Ambush!');
});
test('one long text is cut into sentences; what says nothing goes with the scene before it', () => {
  const f = scenesInNotes('The night begins in the harbour, where a sailor sells them a strange key for two silver coins. He is nervous. Then pirates attack the ship at dawn and the captain falls overboard while everyone watches in silence.');
  expect(f.map((x) => x.ready)).toEqual(['sea/harbour', 'sea/boarders']);
  expect(f[0].note).toContain('He is nervous.');
});
test('Arabic notes', () => {
  expect(got('1. الخان: يقابلون التاجر\n2. قافلة في الصحراء\n3. كمين\n4. الوحش الأخير\n5. الكنز')).toEqual(['tavern/tavern', 'desert/caravan', 'wilderness/ambush', 'dungeon/boss', 'dungeon/gold']);
});
test('a numbered line with no word of ours is kept and marked; the same place twice is one scene', () => {
  expect(scenesInNotes('1. Zanthar')[0]).toMatchObject({ name: 'Zanthar', guess: true });
  expect(scenesInNotes('1. Zanthar\n2. The crypt\n3. The forest').map((f) => [f.ready, f.guess])).toEqual([['city/market', true], ['dungeon/halls', false], ['wilderness/path', false]]);
  expect(scenesInNotes('The tavern\nBack to the tavern').length).toBeLessThanOrEqual(2);
  expect(scenesInNotes('hello there')).toEqual([]);
  expect(scenesInNotes('')).toEqual([]);
});
test('every word list names a scene that exists', () => {
  const all = new Set(READY.flatMap((r) => r.scenes.map((s) => `${r.id}/${s.id}`)));
  for (const w of ['tavern', 'dragon', 'oasis', 'pirate', 'ritual', 'heist']) for (const id of matches(w)) { expect(all.has(id), id).toBe(true); expect(READY_SCENE_ID.test(id)).toBe(true); }
});

test('a plan said in one breath: every part of it is a scene, in order', () => {
  expect(got('they reach the harbour at dusk, an ambush, the witch\'s hut, the boss')).toEqual(['sea/harbour', 'wilderness/ambush', 'horror/house', 'dungeon/boss']);
  expect(got('Tavern first, then the forest road and then a goblin ambush; finally the dragon')).toEqual(['tavern/tavern', 'wilderness/path', 'wilderness/ambush', 'dungeon/boss']);
  expect(got('tavern -> old crypt -> the lich')).toEqual(['tavern/tavern', 'dungeon/halls', 'dungeon/boss']);
  expect(got('يوصلون الميناء وقت الغروب، كمين، كوخ الساحرة، وبعدها الزعيم')).toEqual(['sea/harbour', 'wilderness/ambush', 'horror/house', 'dungeon/boss']);
});
test('a part of it with no word of ours is a scene to look at when it reads as one, else a detail of the one before', () => {
  expect(scenesInNotes('the tavern, tired and wet, the Zanthar, the crypt').map((f) => [f.name, f.guess])).toEqual([['the tavern', false], ['the Zanthar', true], ['the crypt', false]]);
  expect(scenesInNotes('the tavern, tired and wet, the forest, the crypt')[0].note).toBe('tired and wet');
});
test('a line of a list is one scene, with its commas; plain sentences are not cut at them', () => {
  expect(got('1. The crypt, with traps and a goblin\n2. The forest, then a wolf')).toEqual(['dungeon/halls', 'wilderness/path']);
  expect(got('They drink in the tavern with a man who knows the forest, the crypt and the temple better than anybody else alive in the whole valley.')).toEqual(['tavern/tavern']);
});
test('notes under headings: the scenes are read, the secrets, people and treasure are not', () => {
  const f = scenesInNotes(`# Session 12
## Strong start
Bandits ambush the caravan
## Scenes
- The market of Vell
- The haunted mansion
## Secrets and clues
- The baron is a vampire
- The temple hides a tunnel
## NPCs
Mira, a sailor
## Treasure
- 200 gold`);
  expect(f.map((x) => x.ready)).toEqual(['wilderness/ambush', 'city/market', 'horror/house']);
  expect(JSON.stringify(f)).not.toMatch(/vampire|tunnel|Mira|200/);
  expect(got('## المشاهد\n- الخان\n- السرداب\n## الأسرار\n- الملك هو الشرير')).toEqual(['tavern/tavern', 'dungeon/halls']);
});
test('the time of day is weather for the scene, not a scene; the first place named wins a tie', () => {
  expect(got('They reach the harbour at dawn')).toEqual(['sea/harbour']);
  expect(got('Night road')).toEqual(['tavern/road']);
  expect(got('Dawn')).toEqual(['horror/dawn']);
});
test('short Arabic words count only as words: a servant is not blood, a luxury is not a trap', () => {
  expect(matches('الخادم')).not.toContain('horror/here');
  expect(matches('شي فخم')).not.toContain('dungeon/moves');
  expect(matches('فخ في الممر')).toContain('dungeon/moves');
  expect(matches('والتنين')).toEqual(['dungeon/boss']);
  // written with or without the dots and the hamza
  expect(matches('الغابه')).toEqual(matches('الغابة'));
});
test('each scene gets ambience and effects from its words, on top of what the ready scene has', () => {
  const [a, b, c] = scenesInNotes('1. The harbour in heavy rain, a bell rings\n2. The crypt: a door slams, swords\n3. The forest at night');
  expect(a.amb).toMatchObject({ sea: 0.35, rain: 0.5 });
  expect(a.fx[0]).toBe('bell');
  expect(b.fx.slice(0, 2)).toEqual(['door', 'sword']);
  expect(c.amb).toMatchObject({ crickets: 0.5 });
  expect(c.amb!.birds, 'no birdsong at night').toBeUndefined();
  // nothing said: the ready scene's own ambience, and effects that fit the place
  const plain = scenesInNotes('The tavern')[0];
  expect(plain.amb).toBeUndefined();
  expect(plain.fx.length).toBe(3);
});
test('every ready scene has effects of its own to start with', () => {
  for (const r of READY) for (const s of r.scenes) { const { fx } = cuesFor(`${r.id}/${s.id}`); expect(fx.length, s.id).toBe(3); expect(new Set(fx).size).toBe(3); }
});
test('what a line is called says more than where it stands in the plan', () => {
  expect(scenesInNotes('**Opening:** funeral of the old king\n**End:** the ritual').map((f) => f.name)).toEqual(['funeral of the old king', 'the ritual']);
  expect(got('رحلة في الصحراء، عاصفة رملية، يلاقون واحة، قطاع طرق، والتنين في الأخير')).toEqual(['desert/caravan', 'wilderness/storm', 'desert/oasis', 'wilderness/ambush', 'dungeon/boss']);
  expect(scenesInNotes('Travel to Greywater (random encounter: 2 owlbears)')[0].name).toBe('');
});

// A tavern is often written by its name alone.
test('a tavern known by its name only', () => {
  for (const name of ['The Drunken Goat', 'The Prancing Pony', 'The Rusty Flagon', 'The Laughing Giant', 'The Golden Tankard', 'Drinks with the captain'])
    expect(scenesInNotes(`1. ${name}: Mira lies to them\n2. The harbour`)[0], name).toMatchObject({ name, ready: 'tavern/tavern', guess: false });
  expect(got('1. A rusty gate in the dungeon\n2. The harbour\n3. The boss')[0]).toBe('dungeon/halls');
  expect(got('1. The drunks start a brawl\n2. The red dragon\n3. The merchant')).toEqual(['tavern/brawl', 'dungeon/boss', 'city/market']);
});

test('a private note gets the lines it needs, five at most', () => {
  expect([noteRows(), noteRows('Mira lies'), noteRows('Mira lies to them about the map she sold'), noteRows('a\nb\nc'), noteRows('x'.repeat(900))]).toEqual([1, 1, 2, 3, 5]);
});
