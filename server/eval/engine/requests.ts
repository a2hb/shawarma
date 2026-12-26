// The engine benchmark's fixed requests: 60 things people ask Shawarma for, in five groups. Half of each group is
// for finding and fixing faults (`dev`), the other half only for deciding whether a change stays (`held`): never
// read a held-out track to decide what to fix. Do not edit a request once a baseline exists; add new ones.
import { SIMPLE_BEAT } from '../../src/ai/starter';
import { TEMPLATES } from '../../../studio/app/src/projects/templates';
import type { ArabicPicks, Lang } from '@shawarma/shared';

export type Group = 'genre' | 'game' | 'video' | 'arabic' | 'edit';
export type Half = 'dev' | 'held';
export interface EngineCase {
  id: string; group: Group; half: Half; message: string;
  /** The code the request starts from: the simple beat for a new track, a shipped track for an edit. */
  code: string;
  /** A set of looping scenes (the app sends intent 'board'). */
  board?: boolean;
  /** It must repeat with no seam (rated on it too): the game beds, and a request that says loop. */
  loop?: boolean;
  /** The page's language, and Arabic mode's picks. */
  lang?: Lang; arabic?: ArabicPicks;
}

const NEW = SIMPLE_BEAT.code;
const from = (id: string) => TEMPLATES.find((t) => t.id === id)!.code;
type Row = [message: string, extra?: Partial<EngineCase>];

const GENRE: Row[] = [
  ['lo-fi beat to study to, warm and sleepy'], ['deep house with a rolling bassline'],
  ['dark trap beat with an 808 that slides'], ['90s boom bap with a dusty piano'],
  ['synthwave for a night drive'], ['liquid drum and bass with soft pads'],
  ['funky disco with a slap bass and strings'], ['minimal techno, hypnotic, 130 bpm'],
  ['slow jazz trio, brushes, upright bass and piano'], ['reggaeton beat with a catchy lead'],
  ['ambient drone that slowly changes'], ['happy ukulele style pop tune'],
  ['bossa nova for a cafe'], ['aggressive industrial beat with metal hits'],
];
const GAME: Row[] = [
  ['Music for our Friday game: tavern, travel, fight, boss, rest', { board: true }], ['Music for our game: haunted manor, chase, ritual, escape', { board: true }],
  ['cosy tavern music with lute and flute'], ['boss fight with a dragon, heavy drums and brass'],
  ['sneaking through a dark dungeon'], ['sad farewell after a hero dies'],
  ['a busy medieval market in the sun'], ['a sci-fi space station with something wrong'],
  ['walking through an enchanted elven forest'], ['victory fanfare then a calm loop'],
  ['stormy sea voyage on a pirate ship'], ['tense puzzle room with a ticking clock'],
];
const VIDEO: Row[] = [
  ['calm background music for a cooking video, nothing that fights with a voice'], ['30 second upbeat intro for a tech review channel'],
  ['soft piano bed for a wedding video'], ['energetic gym video track'],
  ['product ad music, clean and modern, 20 seconds'], ['travel vlog music, sunny and light'],
  ['documentary background, serious and thoughtful'], ['a loop for a podcast intro with a groove'],
  ['time-lapse of a city at night'], ['funny sneaky music for a pet video'],
];
const ARABIC: Row[] = [
  ['oud and darbuka, maqsum, medium tempo'], ['slow oud taqsim with a soft drum'],
  ['khaleeji wedding beat with claps'], ['ney over a quiet desert night'],
  ['Arabic trap with oud'], ['a happy saidi dance'],
  ['سو لي لحن عود هادي للقهوة', { lang: 'ar' }], ['إيقاع خليجي حماسي لفيديو سيارات', { lang: 'ar' }],
  ['ابغى لحن حزين بالناي', { lang: 'ar' }], ['موسيقى خلفية لفيديو سفر في الصحراء', { lang: 'ar' }],
  ['a calm track for the evening', { arabic: { maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' } }], ['something mysterious', { arabic: { maqam: 'hijaz', rhythm: 'malfuf', lead: 'ney' } }],
];
const EDIT: Row[] = [
  ['add a melody on top that people remember', { code: from('house') }], ['make it sadder and slower', { code: from('house') }],
  ['add a bassline', { code: from('breakbeat') }], ['turn this into a full track with an intro, a build, a drop and an outro', { code: from('breakbeat') }],
  ['the pads are too loud, and it is boring, make it move more', { code: from('ambient') }], ['add a soft beat under it', { code: from('ambient') }],
  ['make the drums busier in the last part', { code: from('maqam') }], ['add a second melody that answers the first one', { code: from('maqam') }],
  ['make it more exciting', { code: NEW }], ['add chords and a bass that fit together', { code: NEW }],
  ['swap the piano for a softer sound and add a break in the middle', { code: from('house') }], ['make it sound like night', { code: from('breakbeat') }],
];

const build = (group: Group, rows: Row[]): EngineCase[] =>
  rows.map(([message, extra], i) => ({ id: `${group[0]}${String(i + 1).padStart(2, '0')}`, group, half: i % 2 ? 'held' : 'dev', message, code: NEW, ...(group === 'game' || /\bloop/i.test(message) ? { loop: true } : {}), ...extra }));
export const CASES: EngineCase[] = [...build('genre', GENRE), ...build('game', GAME).map((c) => ({ ...c, id: c.id.replace('g', 's') })), ...build('video', VIDEO), ...build('arabic', ARABIC), ...build('edit', EDIT)];
