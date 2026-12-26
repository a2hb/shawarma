// 24 fixed requests for the AI cost/speed check. Songs: the five starting templates and
// the landing demo song. `tier` = the cheapest model I expect to do it well (small → Haiku, normal → Sonnet,
// big → Opus); the measured results decide, this label is only what the routers are scored against later.
// `expect`: 'edit' (the code must change and run), 'none' (the code must not change); `check` = an extra
// automatic test on the final code where the request has an exact answer.
import { TEMPLATES } from '../../../studio/app/src/projects/templates';

export type Tier = 'small' | 'normal' | 'big';
export interface Case { id: string; song: string; code: string; message: string; kind: string; tier: Tier; expect: 'edit' | 'none'; check?: (code: string) => boolean }

/** The landing page's old demo track, kept as a fixed case input. */
const DEMO_SONG = "setcpm(25) // 100 BPM\n\nconst drums = s(\"bd ~ ~ ~, ~ ~ sd ~\").gain(.5)\nconst keys = note(\"<[c4,eb4,g4] [ab3,c4,eb4] [bb3,d4,f4] [g3,bb3,d4]>\")\n  .s(\"piano\").gain(.3).room(.4)\n\nstack(drums, keys)\n";
const song = (id: string) => (id === 'demo' ? DEMO_SONG : TEMPLATES.find((t) => t.id === id)!.code);
// setcpm(32), setcpm(174/4), setcpm(128 / 4): plain numbers and one division
const cpm = (code: string) => { const m = /setcpm\(\s*([\d.]+)\s*(?:\/\s*([\d.]+))?\s*\)/.exec(code); return m ? Number(m[1]) / (m[2] ? Number(m[2]) : 1) : NaN; };

const raw: Omit<Case, 'code'>[] = [
  // small edits
  { id: 's1', song: 'empty-beat', message: 'make it 128 bpm', kind: 'small edit', tier: 'small', expect: 'edit', check: (c) => Math.abs(cpm(c) - 32) < 0.01 },
  { id: 's2', song: 'house', message: 'make the hi-hats quieter', kind: 'small edit', tier: 'small', expect: 'edit' },
  { id: 's3', song: 'demo', message: 'swap the piano for an electric piano sound', kind: 'small edit', tier: 'small', expect: 'edit', check: (c) => !/s\("piano"\)/.test(c) },
  { id: 's4', song: 'ambient', message: 'add more reverb to everything', kind: 'small edit', tier: 'small', expect: 'edit' },
  { id: 's5', song: 'breakbeat', message: 'slow it down a little', kind: 'small edit', tier: 'small', expect: 'edit', check: (c) => cpm(c) < 34 && cpm(c) >= 25 },
  { id: 's6', song: 'house', message: 'mute the bass', kind: 'small edit', tier: 'small', expect: 'edit' },
  { id: 's7', song: 'empty-beat', message: 'add a clap on 2 and 4', kind: 'small edit', tier: 'small', expect: 'edit', check: (c) => /cp/.test(c) },
  { id: 's8', song: 'maqam', message: 'make the drums a bit louder', kind: 'small edit', tier: 'small', expect: 'edit' },
  // normal edits
  { id: 'n1', song: 'demo', message: 'add a bassline', kind: 'normal edit', tier: 'normal', expect: 'edit' },
  { id: 'n2', song: 'empty-beat', message: 'add a simple chord progression on piano', kind: 'normal edit', tier: 'normal', expect: 'edit', check: (c) => /piano/.test(c) },
  { id: 'n3', song: 'house', message: 'make the drums busier in the last section', kind: 'normal edit', tier: 'normal', expect: 'edit' },
  { id: 'n4', song: 'ambient', message: 'add a slow melody on top', kind: 'normal edit', tier: 'normal', expect: 'edit' },
  { id: 'n5', song: 'maqam', message: 'add a percussion layer that fits the groove', kind: 'normal edit', tier: 'normal', expect: 'edit' },
  { id: 'n6', song: 'breakbeat', message: 'add a sub bass that follows the kick', kind: 'normal edit', tier: 'normal', expect: 'edit' },
  { id: 'n7', song: 'demo', message: 'make it darker', kind: 'normal edit', tier: 'normal', expect: 'edit' },
  { id: 'n8', song: 'house', message: 'add a riser before the drop', kind: 'normal edit', tier: 'normal', expect: 'edit' },
  // big: arrangement and rewrites
  { id: 'b1', song: 'empty-beat', message: 'turn this into a full song with an intro, a build, a drop and an outro', kind: 'arrangement', tier: 'big', expect: 'edit', check: (c) => /arrange\(/.test(c) },
  { id: 'b2', song: 'demo', message: 'arrange this into intro, verse, chorus and outro, about two minutes long', kind: 'arrangement', tier: 'big', expect: 'edit', check: (c) => /arrange\(/.test(c) },
  { id: 'b3', song: 'ambient', message: 'rewrite this as a drum and bass track at 174 bpm but keep the pads', kind: 'rewrite', tier: 'big', expect: 'edit', check: (c) => Math.abs(cpm(c) - 43.5) < 0.6 },
  { id: 'b4', song: 'maqam', message: 'add a second section in a different maqam and alternate between the two', kind: 'arrangement', tier: 'big', expect: 'edit' },
  { id: 'b5', song: 'house', message: 'add a breakdown with only the pads and a lead before the last section', kind: 'arrangement', tier: 'big', expect: 'edit' },
  // genres and eras, the requests that failed before
  { id: 'g1', song: 'empty-beat', message: 'make the drums sound like the 80s', kind: 'genre', tier: 'normal', expect: 'edit' },
  { id: 'g2', song: 'empty-beat', message: 'give me a classic 808 trap beat', kind: 'genre', tier: 'normal', expect: 'edit' },
  { id: 'g3', song: 'house', message: 'make it feel like 90s house', kind: 'genre', tier: 'normal', expect: 'edit' },
  { id: 'g4', song: 'empty-beat', message: 'add a darbuka rhythm', kind: 'genre', tier: 'normal', expect: 'edit', check: (c) => /darbuka/.test(c) },
  { id: 'g5', song: 'maqam', message: 'add a riq on top', kind: 'genre', tier: 'small', expect: 'edit', check: (c) => /riq/.test(c) },
  { id: 'g6', song: 'breakbeat', message: 'swap the drums for a 909 kit', kind: 'genre', tier: 'small', expect: 'edit', check: (c) => /909/.test(c) },
  // explain and off topic: no change
  { id: 'e1', song: 'breakbeat', message: 'explain how this breakbeat works', kind: 'explain', tier: 'small', expect: 'none' },
  { id: 'e2', song: 'demo', message: 'what does .room do here?', kind: 'explain', tier: 'small', expect: 'none' },
  { id: 'o1', song: 'maqam', message: 'write me a cover letter for an office job', kind: 'off topic', tier: 'small', expect: 'none' },
];

export const CASES: Case[] = raw.map((r) => ({ ...r, code: song(r.song) }));
