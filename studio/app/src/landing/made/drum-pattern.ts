import type { MadeFor } from './types';

// The drum tool: the song box makes the beat; the examples are the drum-pattern guide's own (learn/snippets.ts).
export const DRUM_PATTERN: MadeFor = {
  id: 'drum-pattern',
  path: '/tools/drum-pattern',
  name: 'Drum beat maker',
  blurb: 'Describe a beat and hear it, free.',
  title: 'Free AI drum beat maker: describe a beat, hear it',
  description:
    'A free drum beat tool: type the beat you want and hear it in seconds. Then open it in the editor. No sign-up for your first beat.',
  h1: 'Describe a beat. Hear it.',
  h1Tail: 'Hear it.',
  theme: 'drum-machine',
  intro: [
    'Type the beat you want in your own words: a style, a tempo, a feel. Shawarma makes the drums and plays them.',
    'Then open it in the editor and keep going. Ask for busier hi-hats, a fill every four bars, a bass line on top.',
  ],
  songsHeading: 'Two more beats',
  songs: [
    { snippet: 'boomBap', emoji: '🎤', name: 'Boom bap', sound: '90 BPM, swung hi-hats' },
    { snippet: 'house', emoji: '🪩', name: 'House', sound: '124 BPM, four on the floor' },
    { snippet: 'breakbeat', emoji: '⚡', name: 'Breakbeat', sound: '136 BPM, broken kicks' },
  ],
  points: {
    heading: 'How it works',
    steps: true,
    items: [
      { icon: '✍️', title: 'Describe it', text: 'A style and a feel is enough: "a slow trap beat", "a rock beat with a fill".' },
      { icon: '🔊', title: 'Hear it', text: 'The beat plays in a few seconds. Your first one needs no sign-up.' },
      { icon: '🎛️', title: 'Open it in the editor', text: 'Keep the beat and change it by asking, or edit the drums yourself.' },
    ],
  },
  asks: ['busier hi-hats', 'add a fill every four bars', 'make it swing more', 'add a bass line that follows the kick', 'slower, about 80 BPM'],
  faq: [
    { q: 'Is it free?', a: 'Yes. Your first beat needs no sign-up, and making and editing beats is free.' },
    { q: 'Can I edit the drums myself?', a: 'Yes. Each beat is a short line of text, like "bd ~ sd ~". The drums guide shows how to read and change it.' },
    { q: 'Can it make a full track?', a: 'Yes. Ask for a bass line, chords and a melody on top of your beat.' },
  ],
  box: {
    heading: 'Make your beat',
    text: 'A boom bap beat is already typed in. Describe yours, or press the button.',
    request: 'Just drums: a boom bap beat at 90 BPM with swung hi-hats',
  },
};
