// The home page's code section (Landing.tsx): one track in four lines, asked for two changes. The three versions are the
// recordings and the code in made/songs/swap.ts, played on /make/music-with-stems (homeCode.test.ts holds them equal); its rings are its notes.
import { hits, steps, type RingPart } from './orbLogic';

export type CodePart = 'drums' | 'bass' | 'keys' | 'melody';
/** A piece of a line: plain, a keyword, a string, a number; `by`: the word in each version. */
export interface Piece { t: string; k?: 'k' | 's' | 'n'; by?: readonly string[] }
export interface CodeLine { part: CodePart; pieces: readonly Piece[] }
const word = (t: string): Piece => ({ t, k: 's' });
const num = (t: string): Piece => ({ t, k: 'n' });
const start = (name: string): Piece[] => [{ t: 'const', k: 'k' }, { t: ` ${name} = ` }];

export const CODE_LINES: readonly CodeLine[] = [
  { part: 'drums', pieces: [...start('drums'), { t: 's(' }, word('"bd ~ ~ bd ~ ~ sd ~, [~ hh]*4"'), { t: ').gain(' }, num('.32'), { t: ')' }] },
  { part: 'bass', pieces: [...start('bass'), { t: 'note(' }, word('"<d2 g1 a1 d2>"'), { t: ').s(' }, word('"gm_acoustic_bass"'), { t: ')' }] },
  { part: 'keys', pieces: [...start('keys'), { t: 'note(' }, word('"<[d3,f3,a3] [g2,bb2,d3] [a2,c#3,e3] [d3,f3,a3]>"'), { t: ').s(' }, { t: '', k: 's', by: ['"gm_epiano1"', '"gm_epiano1"', '"gm_string_ensemble_1"'] }, { t: ')' }] },
  { part: 'melody', pieces: [...start('melody'), { t: 'note(' }, word('"<[d3 e3 f3 a3] [g3 f3 e3 d3] [c#3 e3 a3 g3] [f3 e3 d3 ~]>"'), { t: ').s(' }, { t: '', k: 's', by: ['"piano"', '"oud"', '"oud"'] }, { t: ')' }] },
];
export const pieceText = (p: Piece, version: number) => p.by?.[version] ?? p.t;
export const lineText = (l: CodeLine, version: number) => l.pieces.map((p) => pieceText(p, version)).join('');

/** The versions: the recording, and the part that changed. */
export const SWAPS: readonly { clip: string; part?: CodePart }[] = [{ clip: 'made-swap-piano' }, { clip: 'made-swap-oud', part: 'melody' }, { clip: 'made-swap-strings', part: 'keys' }];

const STRUM = [null, 0, null, 0, null, 0, null, 0];
const bassBar = (n: string) => [n, null, null, n, null, null, n, null];
export const CODE_PARTS: readonly RingPart[] = [
  { id: 'keys', level: 0, kind: 'chords', notes: steps(['f3', 'bb2', 'c#3', 'f3'].map((n) => STRUM.map((x) => (x === null ? null : n)))) },
  { id: 'melody', level: 1, kind: 'melody', notes: steps([['d3', 'e3', 'f3', 'a3'], ['g3', 'f3', 'e3', 'd3'], ['c#3', 'e3', 'a3', 'g3'], ['f3', 'e3', 'd3', null]]) },
  { id: 'bass', level: 1, kind: 'bass', notes: steps(['d2', 'g1', 'a1', 'd2'].map(bassBar)) },
  { id: 'drums', level: 2, kind: 'drums', notes: [...hits([0, 0.375], 2), ...hits([0.75], 1), ...hits([1, 3, 5, 7].map((i) => i / 8), 0)] },
];
