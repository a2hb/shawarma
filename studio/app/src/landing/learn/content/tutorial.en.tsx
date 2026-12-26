// /learn/tutorial in English (Tutorial.tsx draws it; an Arabic tutorial.ar.tsx sits next to it). One of the three
// guides that may name the music engine. Every code block is in snippets.ts and checked by a test.
import { href } from '../../../i18n';
import { C, Code } from '../Code';
import type { GuideText } from './types';

export const TUTORIAL_EN: GuideText = {
  title: 'Strudel tutorial: your first loop',
  lede: () => <>Every track in Shawarma is Strudel code: a language for making music by writing short patterns. You type a line, it plays in a loop, and you change it while it plays. This guide goes from one drum sound to a short track with drums, bass and chords. Each example runs as it is in Shawarma.</>,
  Body: () => (
    <>

      <h2>Cycles: how the code counts time</h2>
      <p>The music is built from <strong>cycles</strong>. A cycle is one turn of the loop, and a pattern fills one cycle unless you tell it otherwise. By default a cycle lasts two seconds. If you count four beats to a cycle, that is 120 beats per minute (BPM).</p>
      <p>This is the one idea to hold on to: the more steps you put in a pattern, the shorter each step gets, because they all share the same cycle.</p>

      <h2>Your first loop</h2>
      <p><C>s</C> plays sounds by name. <C>bd</C> is a bass drum (a kick) and <C>sd</C> is a snare:</p>
      <Code id="first">Two steps, so each sound gets half the cycle: kick, snare, kick, snare.</Code>
      <p>Add steps and they get shorter. <C>hh</C> is a closed hi-hat:</p>
      <Code id="firstFour" />
      <p>The text inside the quotes is called <strong>mini-notation</strong>. It is a small language for rhythm, and most of the music happens inside those quotes.</p>

      <h2>Rests, repeats and groups</h2>
      <p>A <C>~</C> is a rest: the step is there but silent.</p>
      <Code id="rests" />
      <p><C>*</C> repeats a step inside its own space. <C>bd*2</C> plays two kicks where one would be:</p>
      <Code id="repeat" />
      <p>Square brackets squeeze several steps into one. Here the second and fourth steps are split in two. <C>oh</C> is an open hi-hat:</p>
      <Code id="brackets" />
      <p>Angle brackets play one item per cycle, taking turns. This plays a snare on the first cycle and a clap (<C>cp</C>) on the next:</p>
      <Code id="alternate" />

      <h2>Layers</h2>
      <p>A comma inside the quotes plays patterns at the same time. Three layers: a kick on every beat, hats between the beats, a snare on beats two and four.</p>
      <Code id="layers" />
      <p>The same thing with <C>stack</C>, which keeps each layer on its own line. This is easier to read once layers get longer, and you can give each one its own effects.</p>
      <Code id="stack" />

      <h2>Notes and chords</h2>
      <p><C>note</C> plays pitches. Write a note name, an optional <C>#</C> or <C>b</C>, and an octave: <C>c4</C> is middle C, <C>c3</C> the C below it. <C>.s("piano")</C> chooses the instrument; without it you hear a plain triangle-wave synth.</p>
      <Code id="notes">A C major seventh chord, one note at a time.</Code>
      <p>Numbers work too. They are MIDI note numbers, where 60 is middle C:</p>
      <Code id="midi" />
      <p>Put notes inside brackets with commas between them to play a chord. Inside angle brackets, you get one chord per cycle:</p>
      <Code id="chords">C, A minor, F and G: one chord per cycle.</Code>

      <h2>Scales</h2>
      <p>With <C>n</C> and <C>scale</C> you write steps of a scale instead of note names. <C>0</C> is the first note of the scale, <C>2</C> the third, <C>4</C> the fifth. Any step stays in key, so it is hard to play a wrong note.</p>
      <Code id="scale">The last step alternates between the 7th and the octave.</Code>
      <p>Scale names follow the root and octave after a colon: <C>C4:major</C>, <C>A3:minor</C>, <C>D4:dorian</C>, <C>E3:phrygian</C>, <C>G4:pentatonic</C>.</p>

      <h2>Choosing sounds</h2>
      <p>There are a few built-in synths: <C>sawtooth</C>, <C>square</C>, <C>triangle</C> and <C>sine</C>. This plays the same bass line through each in turn:</p>
      <Code id="synths" />
      <p>Instruments named <C>gm_…</C> are General MIDI recordings: guitars, strings, organs, brass and more (the <a href={href('/learn/cheat-sheet#sounds')}>cheat sheet</a> lists some).</p>
      <Code id="instruments" />
      <p>Most drum sounds have several recordings. A number after a colon picks one, counting from 0:</p>
      <Code id="sampleIndex" />

      <h2>Tempo</h2>
      <p><C>setcpm</C> sets the tempo in cycles per minute. With four beats to a cycle, divide the BPM you want by 4. You can write the sum and let the code work it out:</p>
      <Code id="tempo" />

      <h2>Effects</h2>
      <p>Functions after a dot change how a pattern sounds, and you can chain as many as you like. <C>lpf</C> is a low-pass filter (lower numbers sound darker), <C>gain</C> is volume, <C>room</C> is reverb.</p>
      <Code id="effects" />
      <p>An effect can take a pattern too. Here the hats get a volume pattern, loud, soft, medium, soft, repeated twice per cycle, which makes a straight line of hats groove:</p>
      <Code id="patternEffect" />

      <h2>Movement and change</h2>
      <p><C>sine</C> is a value that rises and falls smoothly. <C>range</C> sets how far it moves and <C>slow(8)</C> makes one sweep take eight cycles. Used on the filter, it opens and closes the sound over time:</p>
      <Code id="signal" />
      <p><C>lastOf</C> changes every fourth cycle (or any number you give it), which is a quick way to get a fill at the end of a phrase:</p>
      <Code id="lastOf">Three plain bars, then one played twice as fast.</Code>

      <h2>Putting it together</h2>
      <p>Name each part with <C>const</C>, then stack them. This is how most tracks in Shawarma are laid out, so you can find a part and change it.</p>
      <Code id="together">Drums, a bass note per beat, and piano chords on the off-beats.</Code>
      <p>From here, try changing one thing at a time: a note in the bass, the number in <C>lpf</C>, a step in the drums. The <a href={href('/learn/drum-patterns')}>drum patterns guide</a> goes further with rhythm, and the <a href={href('/learn/examples')}>example tracks</a> show longer pieces with an intro and sections built with <C>arrange</C>.</p>
    </>
  ),
};
