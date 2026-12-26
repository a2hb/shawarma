// The five lessons on /learn in English (LearnIndex.tsx draws them; course.ar.tsx sits next to it). Five lessons on one short track: each
// changes one thing, with Listen on the track before and after. Every code block is in snippets.ts (course*).
import { href } from '../../../i18n';
import { C, Code } from '../Code';
import type { GuideText } from './types';

export const COURSE_EN: GuideText = {
  title: 'Learn by changing one thing: five short lessons',
  lede: () => <>No account needed. Each lesson shows a short track, then the same track with one thing changed. Press Listen on both and hear what the change does. You learn to read the code by hearing it.</>,
  Body: () => (
    <>
      <h3>The track you start with</h3>
      <p>Every lesson starts from this track. It has three parts, one per line: <C>drums</C>, <C>bass</C> and <C>keys</C>. The last line plays them together. You do not need to know JavaScript: apart from <C>const</C> and a few brackets, it is all in the patterns.</p>
      <Code id="courseBase">100 beats a minute: a kick and a snare, a low bass and piano chords.</Code>

      <h3>Lesson 1: faster or slower</h3>
      <p>The first line sets the tempo. <C>setcpm(25)</C> means 25 bars a minute; with four beats a bar, that is 100 beats a minute. Change 25 to 32:</p>
      <Code id="courseTempo">The same track at 128 beats a minute. Nothing else changed.</Code>

      <h3>Lesson 2: busier drums</h3>
      <p>The text in quotes is the rhythm. Each word is a step in one bar. <C>[~ hh]*2</C> plays a hi-hat twice a bar; <C>hh*8</C> plays it eight times:</p>
      <Code id="courseDrums">The kick and snare are the same. The hi-hats now run through the bar.</Code>

      <h3>Lesson 3: new notes</h3>
      <p>The bass plays one note a bar: C, A, F, G. Put two notes in brackets and the bar splits between them. Here each note jumps up an octave (<C>c2</C> to <C>c3</C>) and back:</p>
      <Code id="courseNotes">The same four notes, now a bouncing bass line.</Code>

      <h3>Lesson 4: another instrument</h3>
      <p><C>.s("piano")</C> chooses who plays the chords. Write another name, and the same chords move to it:</p>
      <Code id="courseSound">The chords on a marimba. The notes did not change, only the sound.</Code>

      <h3>Lesson 5: darker or brighter</h3>
      <p><C>lpf</C> is a filter: it cuts the high sounds above its number. A low number sounds dark and muffled; a high one sounds bright. Change 600 to 2500:</p>
      <Code id="courseFilter">The bass opens up and cuts through. The notes and rhythm stay the same.</Code>

      <h3>Now ask the chat for a change</h3>
      <p>You changed a tempo, a rhythm, notes, a sound and a filter. That is most of what a change is. In Shawarma you do not have to write it: type the change in words, like "faster, with busier hi-hats", and the chat changes those lines while the track plays.</p>
      <p><a href={`${href('/')}#ld-title`}>Make a track and ask for a change</a>. Your first track is free, with no sign-up. When you want to go further, the <a href={href('/learn/tutorial')}>tutorial</a> and the <a href={href('/learn/drum-patterns')}>drum patterns</a> guide take the code further.</p>
    </>
  ),
};
