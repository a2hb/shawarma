// The seven ready tables: played with no account and no AI call. Each is one track whose scenes are marked in its
// code (shared/src/scenes.ts), as a person's own board is: "Make it yours" opens that code as a track. The names
// here are ids; what people read is in i18n (table.ready.*), in both languages, and the marks in the code are
// English.
import { READY_TABLES } from '@shawarma/shared';
import type { AmbienceId } from '../ambience/list';
import tavern from './tavern';
import dungeon from './dungeon';
import wilderness from './wilderness';
import city from './city';
import horror from './horror';
import sea from './sea';
import desert from './desert';

/** The line drawing on a scene's button (table/Emblem.tsx). */
export type EmblemId = 'mug' | 'candle' | 'cards' | 'swords' | 'moon' | 'fire' | 'stairs' | 'torch' | 'eye' | 'crown' | 'gem' | 'tree' | 'peak' | 'bolt' | 'paw' | 'tent'
  | 'stall' | 'mask' | 'run' | 'temple' | 'anchor' | 'house' | 'ghost' | 'door' | 'sun' | 'ship' | 'lantern' | 'wave' | 'fish' | 'palm' | 'camel' | 'column' | 'note';

export interface ReadyScene { /** Its words are table.ready.<table>.<id> and …<id>.hint */ id: string; emblem: EmblemId; amb: Partial<Record<AmbienceId, number>> }
export interface ReadyTable { id: ReadyId; code: string; scenes: ReadyScene[] }
export const READY_IDS = READY_TABLES;
export type ReadyId = (typeof READY_IDS)[number];
export const isReadyId = (x: unknown): x is ReadyId => READY_IDS.includes(x as ReadyId);

export const READY: readonly ReadyTable[] = [
  { id: 'tavern', code: tavern, scenes: [
    { id: 'tavern', emblem: 'mug', amb: { crowd: 0.5, fire: 0.4 } }, { id: 'corner', emblem: 'candle', amb: { fire: 0.5, rain: 0.3 } }, { id: 'cards', emblem: 'cards', amb: { crowd: 0.35 } },
    { id: 'brawl', emblem: 'swords', amb: { crowd: 0.7 } }, { id: 'road', emblem: 'moon', amb: { wind: 0.4, crickets: 0.4 } }, { id: 'fireside', emblem: 'fire', amb: { fire: 0.6 } }] },
  { id: 'dungeon', code: dungeon, scenes: [
    { id: 'down', emblem: 'stairs', amb: { drips: 0.6, wind: 0.2 } }, { id: 'halls', emblem: 'torch', amb: { fire: 0.35, drips: 0.3 } }, { id: 'moves', emblem: 'eye', amb: { drips: 0.4 } },
    { id: 'fight', emblem: 'swords', amb: {} }, { id: 'boss', emblem: 'crown', amb: { wind: 0.3 } }, { id: 'gold', emblem: 'gem', amb: { drips: 0.25 } }] },
  { id: 'wilderness', code: wilderness, scenes: [
    { id: 'path', emblem: 'tree', amb: { birds: 0.6, stream: 0.3 } }, { id: 'pass', emblem: 'peak', amb: { wind: 0.6 } }, { id: 'storm', emblem: 'bolt', amb: { rain: 0.7, thunder: 0.6, wind: 0.5 } },
    { id: 'hunted', emblem: 'paw', amb: { wind: 0.3, crickets: 0.3 } }, { id: 'ambush', emblem: 'swords', amb: {} }, { id: 'camp', emblem: 'tent', amb: { fire: 0.6, crickets: 0.5 } }] },
  { id: 'city', code: city, scenes: [
    { id: 'market', emblem: 'stall', amb: { crowd: 0.6, birds: 0.2 } }, { id: 'court', emblem: 'crown', amb: { crowd: 0.2 } }, { id: 'roofs', emblem: 'mask', amb: { wind: 0.35, crickets: 0.2 } },
    { id: 'chase', emblem: 'run', amb: { crowd: 0.3 } }, { id: 'temple', emblem: 'temple', amb: { fire: 0.2 } }, { id: 'docks', emblem: 'anchor', amb: { sea: 0.5 } }] },
  { id: 'horror', code: horror, scenes: [
    { id: 'house', emblem: 'house', amb: { rain: 0.35, wind: 0.3 } }, { id: 'whispers', emblem: 'ghost', amb: { wind: 0.4 } }, { id: 'here', emblem: 'door', amb: { drips: 0.3 } },
    { id: 'run', emblem: 'run', amb: { rain: 0.5, thunder: 0.4 } }, { id: 'ritual', emblem: 'candle', amb: { fire: 0.5 } }, { id: 'dawn', emblem: 'sun', amb: { birds: 0.5 } }] },
  { id: 'sea', code: sea, scenes: [
    { id: 'sail', emblem: 'ship', amb: { sea: 0.6, wind: 0.3 } }, { id: 'harbour', emblem: 'lantern', amb: { sea: 0.35, crowd: 0.4 } }, { id: 'gale', emblem: 'wave', amb: { sea: 0.8, wind: 0.7, thunder: 0.4 } },
    { id: 'boarders', emblem: 'swords', amb: { sea: 0.4 } }, { id: 'deep', emblem: 'fish', amb: { drips: 0.3 } }, { id: 'island', emblem: 'palm', amb: { sea: 0.45, birds: 0.4 } }] },
  { id: 'desert', code: desert, scenes: [
    { id: 'souk', emblem: 'stall', amb: { crowd: 0.55 } }, { id: 'caravan', emblem: 'camel', amb: { wind: 0.4 } }, { id: 'oasis', emblem: 'palm', amb: { stream: 0.4, crickets: 0.5 } },
    { id: 'ruins', emblem: 'column', amb: { wind: 0.6 } }, { id: 'raid', emblem: 'swords', amb: { wind: 0.25 } }, { id: 'palace', emblem: 'temple', amb: { stream: 0.35 } }] },
];
export const readyTable = (id: string): ReadyTable | undefined => READY.find((t) => t.id === id);
