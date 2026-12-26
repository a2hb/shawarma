// The game files (Downloads, "For games"): the plain rules of what the zip holds, shared by the server (which makes
// it: server/src/render/gamePack.ts) and its tests. Which bars loop, the bars before them, the track's key, and the
// words of the text files. Nothing here runs a track or touches a file. The layers' rules: layers.ts.
import { UNPITCHED } from './harmony.mjs';
import { PACK_RIGHTS, packFileStem, type NoteRow } from './partsPack';
import { lastExpression } from './ast';
import { fromProgram, loopProgram, ProgramError } from './program';
import { findScenes, openingStrength } from './scenes';
import type { SoundCredit } from './soundPacks';

/** Longest way in, in seconds and in bars; a longer run-up gives its last 4 bars. */
export const INTRO_MAX_SECONDS = 20;
export const INTRO_MAX_BARS = 8;

/** The bars [start, start + cycles) again and again; a track of named blocks (`$: ...`) has no last line to loop, so all of it does. */
export function loopOf(code: string, start: number, cycles: number): string {
  try { return loopProgram(code, start, cycles); } catch (e) { if (!(e instanceof ProgramError)) throw e; }
  return `${code}\nall(x => x.ribbon(${start}, ${cycles}))`;
}
/**
 * The track as one scene of it opens on the game table: at the scene's own tempo (scenes.ts `cpm`), and with only the
 * parts that play at its opening strength (heat.mjs). A track with neither stays as it is.
 */
export function asSceneOpens(code: string, t: Pick<GameTrack, 'cps' | 'strength'>): string {
  const last = lastExpression(code);
  if (!last || (!t.cps && !t.strength)) return code;
  const tempo = t.cps ? `setcpm(${+(t.cps * 60).toFixed(3)});\n` : '';
  const k = t.strength;
  return `${code.slice(0, last.from)}${tempo}(${last.text})${k ? `.filterValues(v => !v.heat || (v.heat[0] <= ${k} && v.heat[1] >= ${k}))` : ''}${code.slice(last.to)}`;
}
/** The track from bar `start` on. */
export function startFrom(code: string, start: number): string {
  try { return fromProgram(code, start); } catch (e) { if (!(e instanceof ProgramError)) throw e; }
  return `${code}\nall(x => x.early(${start}))`;
}

/**
 * The way in to a loop that starts at bar `start`: the bars just before it. `own`: there are none before it (the loop
 * is the track's beginning), so the loop's last bars lead in.
 */
export function pickIntro(start: number, cycles: number, cps: number): { start: number; cycles: number; own: boolean } {
  const before = Math.floor(start + 1e-9);
  const cap = (n: number) => { while (n > 1 && n / cps > INTRO_MAX_SECONDS) n = Math.floor(n / 2); return n; };
  if (before < 1) { const n = cap(Math.min(4, Math.max(1, Math.floor(cycles / 2)))); return { start: start + cycles - n, cycles: n, own: true }; }
  const n = before <= INTRO_MAX_BARS && before / cps <= INTRO_MAX_SECONDS ? before : cap(Math.min(4, before));
  return { start: start - n, cycles: n, own: false };
}

// ---- the key --------------------------------------------------------------------------------------------------------

export interface TrackKey { /** 0 (C) to 11 (B). */ tonic: number; mode: string; /** The scale's seven steps, in semitones from the tonic. */ steps: number[] }
const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MODES: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], 'harmonic minor': [0, 2, 3, 5, 7, 8, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10], mixolydian: [0, 2, 4, 5, 7, 9, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11], hijaz: [0, 1, 4, 5, 7, 8, 10],
};
const SAME: Record<string, string> = { ionian: 'major', aeolian: 'minor', 'phrygian dominant': 'hijaz', 'major pentatonic': 'major', 'minor pentatonic': 'minor' };
const LETTER: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

/** "D minor". */
export const keyName = (k: TrackKey) => `${NAMES[k.tonic]} ${k.mode}`;

/**
 * The track's key: the scale its code names (`.scale("C4:minor")`), else the one its notes fit best, with weight on
 * long notes and on the low ones (a bass line sits on the tonic). Null: nothing with a pitch.
 */
export function trackKey(code: string, rows: readonly NoteRow[]): TrackKey | null {
  const said = /\.scale\(\s*["'`]\s*([a-g])([#sb]?)-?\d?\s*:\s*([a-z][a-z: ]*?)\s*["'`]\s*\)/i.exec(code);
  if (said) {
    const word = said[3].toLowerCase().replace(/:/g, ' ');
    const mode = SAME[word] ?? word;
    if (MODES[mode]) return { tonic: (LETTER[said[1].toLowerCase()] + (said[2] === 'b' ? 11 : said[2] ? 1 : 0)) % 12, mode, steps: MODES[mode] };
  }
  const pitched = rows.filter((r) => r[2] !== null && !UNPITCHED.test(r[3]));
  if (!pitched.length) return null;
  const all = new Array<number>(12).fill(0);
  const low = new Array<number>(12).fill(0);
  let sum = 0; let bass = 0;
  for (const [a, b, midi] of pitched) {
    const pc = ((Math.round(midi!) % 12) + 12) % 12;
    const w = Math.min(1, Math.max(1 / 16, b - a));
    all[pc] += w; sum += w;
    if (midi! < 48) { low[pc] += w; bass += w; }
  }
  // the loop's first low note: most loops start on their home note
  const firstLow = pitched.filter((r) => r[2]! < 48).sort((a, b) => a[0] - b[0] || a[2]! - b[2]!)[0];
  const home = firstLow ? ((Math.round(firstLow[2]!) % 12) + 12) % 12 : -1;
  let best: TrackKey | null = null;
  let top = -Infinity;
  for (const [mode, steps] of Object.entries(MODES)) {
    for (let tonic = 0; tonic < 12; tonic++) {
      let score = 0;
      for (let pc = 0; pc < 12; pc++) {
        const step = steps.indexOf((pc - tonic + 12) % 12);
        score += (all[pc] / sum) * (step < 0 ? -6 : step === 0 ? 3 : step === 4 ? 2 : step === 2 ? 1.8 : 1);
      }
      if (bass) score += (low[tonic] / bass) * 1.5;
      if (tonic === home) score += 0.8;
      // the plain two win a tie: most tracks never play the step that tells the others apart
      if (mode !== 'major' && mode !== 'minor') score -= 0.05;
      if (score > top) { top = score; best = { tonic, mode, steps }; }
    }
  }
  return best;
}

// ---- what is in the zip ---------------------------------------------------------------------------------------------

/** One thing that loops (or plays once) in the pack. */
export interface GameTrack { name: string; title: string; start: number; cycles: number; once: boolean; /** Its own tempo, in bars a second; none: the track's. */ cps?: number; /** The strength it opens at, when parts of the track say from which one they play. */ strength?: number }

const ONCE = /^(?:win|won|victory|lose|lost|loss|defeat|game over|fanfare)\b|^(?:ال)?(?:فوز|خسارة|هزيمة|نصر|نهاية)/i;
/** A track with scenes gives one file per scene (its board's); Win and Lose play once. Else none: the track has one loop. */
export function gameScenes(code: string): GameTrack[] {
  const taken = new Set<string>();
  const marked = /\.heat\(/.test(code);
  return findScenes(code).map((s) => {
    const base = packFileStem(s.name, `scene-${s.index + 1}`);
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
    taken.add(name);
    return { name, title: s.name, start: s.startCycle, cycles: s.cycles, once: ONCE.test(s.name), ...(s.cpm ? { cps: s.cpm / 60 } : {}), ...(marked ? { strength: openingStrength(s) } : {}) };
  });
}

export const gameZipName = (track: string) => `${packFileStem(track, 'track')}-game-files.zip`;

/** What the text files say about one piece of music in the pack. */
export interface SheetRow { name: string; /** Its place in the zip, with no ending. */ file: string; bars: number; seconds: number; frames: number; once: boolean }
export interface GameSheet {
  track: string; /** What every file name starts with (gameKit.ts engineStem). */ stem: string; bpm: number; key: TrackKey | null; rows: SheetRow[];
  /** The run-up's length, when the pack has one. */
  intro: { bars: number; seconds: number; frames: number } | null;
  /** Three layers; false: the track has too few parts. */
  layers: boolean;
  stingers: boolean;
  /** Its rights certificate (certificate.ts), when it has one. */
  certificate?: { id: string; url: string } | null;
}
const secs = (n: number) => `${n.toFixed(3)} seconds`;
const CRLF = '\r\n';

/** read-me.txt: what each file is, in English and then in Arabic. */
export function readMeText(s: GameSheet, termsUrl: string): string {
  const set = s.rows.some((r) => ['menu', 'level', 'boss'].includes(r.name)) && s.layers;
  const at = (piece: string) => `${s.stem}_${piece}`;
  return [
    `${s.track}: game files`,
    'Made with Shawarma.',
    '',
    `Speed: ${s.bpm} BPM, 4 beats in a bar.`,
    `Key: ${s.key ? keyName(s.key) : 'no notes with a pitch'}.`,
    'Sound: 48000 samples a second, stereo. WAV is 16-bit.',
    '',
    'GODOT (4.3 or later): godot/shawarma_music.gd plays these files. The steps are at the top of the script.',
    'UNITY (2021.3 or later): unity/ShawarmaMusic.cs plays these files. The steps are at the top of the script.',
    'Both scripts are new, and we have not run them inside the engines yet. If one does not work in your project, write to hello@shawarma.example. The sound files work without them.',
    'Both read track.json, change the level on the bar line, and play the short sounds. Keep the folders and the file names as they are.',
    'FMOD and WWISE: use the WAV files. tempo-sheet.csv has the tempo, the bars, the loop points and the key of each file.',
    'WEB: see the web folder below.',
    '',
    `Every file name starts with ${s.stem}, so the files of two tracks never mix.`,
    '',
    'music: each file is whole bars and repeats with no gap.',
    ...s.rows.map((r) => `- ${r.file.split('/').at(-1)}: ${r.bars} bars, ${secs(r.seconds)}, ${r.frames} samples${r.once ? '. Plays once' : ''}`),
    ...(set ? [`  ${at('menu')} is the calm layer, ${at('level')} adds the tense layer, ${at('boss')} is everything.`] : []),
    ...(s.intro ? [
      `- ${at('intro')}: ${s.intro.bars} bars, ${secs(s.intro.seconds)}, ${s.intro.frames} samples. Play it once, then start the music on its last sample.`,
      `- ${at('intro_and_loop')}.ogg: both in one file. It repeats from sample ${s.intro.frames} (tags LOOPSTART and LOOPLENGTH).`,
    ] : []),
    'The loop points are in the files: a smpl chunk in the WAV, LOOPSTART and LOOPLENGTH tags in the OGG.',
    '',
    ...(s.layers ? [
      'layers: calm, tense and fight (the end of each name) have one length. Start all three at the same moment, then change their volumes.',
      'Calm always plays. Add tense, then fight. All three together do not clip.',
      '',
    ] : []),
    ...(s.stingers ? ['stingers: win, lose, pickup and levelup, in the same key. Turn the music down by half (6 dB) under one.', ''] : []),
    'web: the same music for a web page, with a small player. Put the folder on your site and open example.html.',
    '',
    'credits.txt: what to credit, and where you may use the music. ai-disclosure.txt: words for Steam and itch.io.',
    ...(s.certificate ? [`certificate.txt: what you may do with this track. Anyone can check it: ${s.certificate.url}`] : []),
    'badge: a small picture, "Music made with Shawarma", for your game page. Use it if you like it.',
    `Terms: ${termsUrl}`,
    '',
    '----',
    '',
    `ملفات لعبة: ${s.track}`,
    `السرعة: ${s.bpm} نبضة في الدقيقة، و4 نبضات في كل مازورة.`,
    'محرك Godot: شغّل الملفات بالسكربت godot/shawarma_music.gd، والخطوات مكتوبة في أوله.',
    'محرك Unity: شغّل الملفات بالسكربت unity/ShawarmaMusic.cs، والخطوات مكتوبة في أوله.',
    'برامج FMOD و Wwise: استخدم ملفات WAV، وكل ملف سرعته وموازيره ونقاط تكراره ومقامه في tempo-sheet.csv.',
    'مجلد music: كل ملف يتكرر بدون أي فراغ، ونقاط التكرار مكتوبة داخل الملف.',
    ...(s.intro ? ['ملف المقدمة (intro): شغّله مرة وحدة، وبعده على طول شغّل الموسيقى.'] : []),
    ...(s.layers ? ['مجلد layers: ثلاث ملفات بنفس الطول: calm هادي، و tense متوتر، و fight قتال. شغّلها كلها في نفس اللحظة، وغيّر مستوى الصوت لكل واحد.'] : []),
    ...(s.stingers ? ['مجلد stingers: أصوات قصيرة للفوز والخسارة وجمع الأشياء والمستوى الجديد. نزّل صوت الموسيقى للنص تحتها.'] : []),
    'مجلد web: مشغّل صغير لصفحات الويب، ومعه مثال جاهز في example.html.',
    'ملف credits.txt فيه الحقوق، وملف ai-disclosure.txt فيه نص جاهز لمتاجر الألعاب.',
    ...(s.certificate ? [`ملف certificate.txt فيه وش مسموح لك تسوي بهذا اللحن، وأي أحد يقدر يتأكد منه هنا: ${s.certificate.url}`] : []),
    'مجلد badge: صورة صغيرة لصفحة لعبتك، واستخدامها اختياري.',
    '',
  ].join(CRLF);
}

/** One sound's credit, as its licence asks for it. */
export const soundCreditLine = (c: SoundCredit) => `${c.title}, by ${c.author}. Licence: ${c.licence}${c.licenceUrl ? ` (${c.licenceUrl})` : ''}. Source: ${c.sourceUrl}`;

/** credits.txt: the line to show, the credits the sounds ask for, and who owns the music. */
export function gameCreditsText(o: { track: string; credits: readonly SoundCredit[]; termsUrl: string }): string {
  return [
    `${o.track}: credits`,
    '',
    'For the credits screen of your game:',
    `Music: "${o.track}", made with Shawarma (shawarma.example)`,
    '',
    'Sound credits',
    ...(o.credits.length
      ? o.credits.map((c) => `- ${soundCreditLine(c)}`)
      : ['No sound in this track asks for a credit.']),
    '',
    PACK_RIGHTS,
    `Where you may use it: ${o.termsUrl}#use-by-plan`,
    '',
  ].join(CRLF);
}

/** ai-disclosure.txt: words to paste where a store asks about AI. Steam's survey and itch.io's edit page, read. */
export function disclosureText(track: string): string {
  return [
    `AI disclosure for "${track}"`,
    '',
    'Stores ask if your game has content made with AI. Read the text, change what is not true for your game, then paste it.',
    'If you wrote all of the code of this track by hand, the music needs no AI disclosure.',
    '',
    'STEAM (Content Survey, the AI section)',
    'Kind: Pre-Generated. The music is made before the game ships. The game makes nothing with AI while it runs.',
    'Text:',
    'The music in this game was made with Shawarma, a music tool in which an AI model writes music as code. We chose, edited and approved the music before release. The game plays finished audio files. No AI runs while you play.',
    '',
    'ITCH.IO (Edit page, AI Disclosure)',
    'Answer: Yes, the project contains material made by generative AI. If the page asks which kind, choose sound.',
    'Text for your page:',
    'Music made with Shawarma, a music tool that uses AI. Everything else is made by us.',
    '',
  ].join(CRLF);
}
