// /learn/drum-patterns in English (DrumPatterns.tsx draws it; an Arabic drumPatterns.ar.tsx sits next to it). One
// of the three guides that may name the music engine. Every code block is in snippets.ts and checked by a test.
import { href } from '../../../i18n';
import { C, Code } from '../Code';
import type { GuideText } from './types';

/** The drum names used on this page, all in hosted Shawarma's sound packs. */
const DRUMS: [string, string][] = [
  ['bd', 'bass drum (kick)'], ['sd', 'snare drum'], ['hh', 'closed hi-hat'], ['oh', 'open hi-hat'],
  ['cp', 'clap'], ['rim', 'rimshot'], ['lt, mt, ht', 'low, mid and high tom'], ['cr', 'crash cymbal'],
  ['rd', 'ride cymbal'], ['cb', 'cowbell'], ['sh', 'shaker'],
];

export const DRUM_PATTERNS_EN: GuideText = {
  title: 'Strudel drum patterns',
  lede: () => <>Drums are the quickest way into Strudel: one line of mini-notation is a whole beat. This page starts with the grid, then builds common grooves step by step, then adds variation so the loop keeps changing. New to the code? Read the <a href={href('/learn/tutorial')}>tutorial</a> first; it takes ten minutes.</>,
  Body: () => (
    <>

      <h2>The drum names</h2>
      <p>Drum sounds have short names. These are the ones used below:</p>
      <dl className="ld-terms">
        {DRUMS.map(([k, v]) => <div key={k}><dt><C>{k}</C></dt><dd>{v}</dd></div>)}
      </dl>
      <p>Each has a few recordings; add <C>:1</C>, <C>:2</C> and so on to pick another (<C>bd:3</C>).</p>

      <h2>The grid</h2>
      <p>A pattern fills one cycle, and in most music a cycle is one bar of four beats. Write sixteen steps and each step is a sixteenth note, like the sixteen buttons on a drum machine. <C>~</C> is an empty step.</p>
      <Code id="grid16">Kick on beat 1, snare on 2, kick on 3 and just after it, snare on 4.</Code>
      <p>Sixteen steps get long to read. Most patterns below use shorter forms: <C>bd*4</C> for four kicks, <C>[~ hh]</C> for "nothing, then a hat", and a comma between layers.</p>

      <h2>Four on the floor</h2>
      <p>A kick on every beat. This is the base of house, techno and disco.</p>
      <Code id="fourFloor" />
      <p>Add a clap on beats two and four, the backbeat:</p>
      <Code id="backbeat" />

      <h2>Hi-hats</h2>
      <p>Hats set the feel. Eighth notes keep time evenly:</p>
      <Code id="hats8" />
      <p>Hats only between the beats give the off-beat bounce of house music:</p>
      <Code id="hatsOff" />
      <p>Sixteenth notes with a volume pattern sound played rather than programmed. The four values repeat four times per cycle, one per hat:</p>
      <Code id="hats16" />

      <h2>House</h2>
      <p>Four kicks, claps on two and four, off-beat hats and an open hat on the last beat. This is the drum part of the House groove template in Shawarma.</p>
      <Code id="house" />

      <h2>Rock and pop</h2>
      <p>A kick on one and three, a snare on two and four, an extra kick just after beat three, and straight eighth-note hats:</p>
      <Code id="rock" />

      <h2>Boom bap</h2>
      <p>A slower hip-hop beat, at 90 BPM. <C>swing(4)</C> delays every second hat in each beat, which gives the lazy, shuffled feel. Each layer is on its own line, so the swing applies to the hats only.</p>
      <Code id="boomBap" />

      <h2>Breakbeat</h2>
      <p>Syncopated kicks and snares that land off the beat. Here the kick and snare parts use eight steps per cycle, and <C>[~ sd]</C> at the end adds a ghost snare just before the loop comes round.</p>
      <Code id="breakbeat" />

      <h2>Euclidean rhythms</h2>
      <p><C>(3,8)</C> after a sound spreads 3 hits as evenly as possible over 8 steps. Many traditional rhythms are made this way: 3 over 8 is the Cuban tresillo, 5 over 8 the cinquillo. A third number rotates the pattern.</p>
      <Code id="euclid" />
      <p>The same as a function, here 5 cowbell hits over 16 steps:</p>
      <Code id="euclidFn" />

      <h2>Variation</h2>
      <p>A loop that never changes gets tiring. A <C>?</C> after a step drops it at random half the time, so the hats change every bar:</p>
      <Code id="degrade" />
      <p><C>degradeBy</C> sets how often: <C>.3</C> drops about 30% of the hits.</p>
      <Code id="degradeBy" />

      <h2>Fills</h2>
      <p>A fill marks the end of a phrase. With <C>!3</C> inside angle brackets, a bar plays three times and then the fill bar plays once:</p>
      <Code id="fill" />
      <p>Or change the last bar with a function. <C>ply(2)</C> plays every hit twice:</p>
      <Code id="fillFn" />
      <p>A tom run in every fourth bar, over a steady kick:</p>
      <Code id="toms" />
      <p>And a crash at the start of every four bars, which tells the listener a new phrase has begun:</p>
      <Code id="crash" />

      <h2>Beyond the drum kit</h2>
      <p>Any sound works the same way. This is maqsum, one of the most common rhythms in Arabic music, on a darbuka: dum, tek, rest, tek, dum, rest, tek, rest. Two recordings of the drum stand in for the low stroke (dum) and the high one (tek).</p>
      <Code id="maqsum" />
      <p>The <a href={href('/learn/examples#maqam')}>Maqam groove</a> example builds a full piece on a darbuka pattern, and the <a href={href('/learn/cheat-sheet')}>cheat sheet</a> lists every mini-notation symbol used here.</p>
    </>
  ),
};
