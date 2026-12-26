// /learn/examples in English (Examples.tsx draws it; an Arabic examples.ar.tsx sits next to it): the words around
// the New project templates (projects/templates.ts). Keep the notes true to the code in templates.ts.
import type { ReactNode } from 'react';
import { href } from '../../../i18n';
import { C } from '../Code';

export interface ExamplesText {
  title: string;
  lede: () => ReactNode;
  /** Notes on each template, by id: what to listen for, and things to ask the assistant. */
  notes: Record<string, { listen: () => ReactNode; ask: string[] }>;
  /** The last line: how to open one (before the editor opens: by name only), then where to learn the code. */
  open: (comingSoon: boolean) => ReactNode;
}

export const EXAMPLES_EN: ExamplesText = {
  title: 'Example tracks: five tracks with code',
  lede: () => <>These are the starting points in Shawarma's New track window, shown with their full code. Each one is a complete track in code: read the code, or open it in Shawarma and ask for changes in the chat.</>,
  notes: {
    'empty-beat': {
      listen: () => <>The smallest track there is: a kick on every beat and a hi-hat between the beats, at 120 BPM. The comma plays the two parts at once, and <C>gain(.8)</C> leaves room for what you add next.</>,
      ask: ['add a clap on two and four', 'make it 128 BPM and add a bass line in A minor'],
    },
    house: {
      listen: () => <>A 124 BPM groove in four sections. The bass jumps between two octaves on every eighth note, moving through C, A, F and G, one root per bar; a low-pass filter and a short decay keep it tight. Piano chords land on beats two and four. <C>arrange</C> sets the form: four bars of drums, eight of the full groove, four without drums, then the groove again.</>,
      ask: ['make the breakdown longer and filter the bass in it', 'swap the piano for a warm pad'],
    },
    ambient: {
      listen: () => <>Slow chords at 60 BPM, mostly major sevenths, on a sawtooth synth with a long attack and release, so each chord swells in and fades out. The filter follows a sine wave that takes 16 bars to open and close. After eight bars, triangle-wave bells come in with an echo.</>,
      ask: ['add a soft, low drone under the pads', 'make the bells play less often'],
    },
    maqam: {
      listen: () => <>A darbuka at 110 BPM, with low dum and high tek strokes on a sixteen-step grid, and a riq-like shimmer made from filtered white noise. After four bars, a nylon-string guitar plays a line in maqam Hijaz on D (D, E flat, F sharp, G, A, B flat, C) over a low drone on D.</>,
      ask: ['add a second phrase that goes up to the high D', 'make the percussion busier in the last four bars'],
    },
    breakbeat: {
      listen: () => <>A syncopated break at 136 BPM: kicks and snares off the beat over steady eighth-note hats, with a ghost snare just before the loop turns. The square-wave bass rolls between E and A, alternating each bar.</>,
      ask: ['make the bass line busier in the second half', 'give the bass more growl'],
    },
  },
  open: (comingSoon) => <>{comingSoon
    ? <>To open one in Shawarma, sign in, choose <strong>New track</strong> and pick it by name.</>
    : <><strong>Open in Shawarma</strong> makes a new track from that example, after you sign in. You can also pick them by name under <strong>New track</strong>.</>} To learn the code behind them, start with the <a href={href('/learn/tutorial')}>tutorial</a>; the <a href={href('/learn/drum-patterns')}>drum patterns</a> guide explains the beats.</>,
};
