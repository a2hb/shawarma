import type { MadeFor } from './types';

// The loop checker: the visitor's own file, read in the browser (landing/filetools). People search for a "seamless
// loop maker" and "audio loop checker"; the tools there fade blindly. This one measures the join first, keeps the
// exact length where it can, and writes loop points into the file.
export const SEAMLESS_LOOP: MadeFor = {
  id: 'seamless-loop',
  path: '/tools/seamless-loop',
  name: 'Seamless loop checker',
  blurb: 'Drop a file, hear the gap or click, and fix it.',
  title: 'Seamless loop checker and maker: free, in your browser',
  description:
    'Drop a WAV, MP3 or OGG. Hear the gap or click where it repeats, fix it, and download a WAV with loop points. Free, no upload.',
  h1: 'Does it loop? Hear it. Fix it.',
  h1Tail: 'Hear it. Fix it.',
  theme: 'looper',
  intro: [
    'Drop in music or a background sound. The page measures the spot where the end meets the start: a gap, a click, or a fade.',
    'Then it makes the join clean and gives you a WAV for your game or video.',
  ],
  fileTool: 'loop',
  songsHeading: 'Tracks made here that repeat',
  songs: [
    { snippet: 'house', emoji: '🪩', name: 'House beat', sound: '124 BPM, four on the floor' },
    { snippet: 'maqsum', emoji: '🥁', name: 'Maqsum beat', sound: 'darbuka alone: dum and tek, 110 BPM' },
  ],
  sections: [{
    id: 'mf-why-gap',
    heading: 'Why a loop clicks or has a gap',
    cards: [
      { title: 'A gap', text: 'An MP3 has a little silence added at its ends. Each time it repeats, you hear a hole. The page cuts it off.' },
      { title: 'A click', text: 'The last sample and the first are at different heights, so the speaker jumps. A cut at a quiet point removes it.' },
      { title: 'An ending', text: 'The sound fades out, so it stops and starts again. The page finds two places inside that sound the same, and loops between them.' },
    ],
  }],
  points: {
    heading: 'How it works',
    steps: true,
    items: [
      { icon: '📂', title: 'Drop your file', text: 'WAV, MP3, OGG or FLAC, up to 10 minutes. It is read on your device and never uploaded.' },
      { icon: '👂', title: 'Hear the join', text: 'Play it on repeat, or hear only the join. Switch between the fixes while it plays.' },
      { icon: '⬇️', title: 'Download the WAV', text: 'The loop points are written inside the file. Godot reads them when you import it.' },
    ],
  },
  asks: ['make it loop with no gap', 'a calmer version for the menu', 'take the drums out', 'add tension for a fight', 'make it 30 seconds long'],
  faq: [
    { q: 'Is my file uploaded?', a: 'No. Your browser reads the file and makes the new one on your device. Its sound and its name are never sent.' },
    { q: 'Does the crossfade change the length?', a: 'Not when there is sound before or after the loop: that sound fades in, so the beat stays. For a whole file it gets shorter, and the page says by how much.' },
    { q: 'Why do I get a WAV and not an MP3?', a: 'An MP3 adds silence at its ends, which brings the gap back. A WAV keeps every sample where it is.' },
    { q: 'What are loop points?', a: 'Two numbers inside the WAV that say where to jump back. An opening can play once, and the rest repeats.' },
    { q: 'Is it free?', a: 'Yes, with no sign-up. It has no limit, because your own device does the work.' },
  ],
  box: {
    heading: 'Or make new music that repeats',
    text: 'Say what it is for. An AI writes the notes, and you change any part by asking.',
    request: 'Calm exploration music for a game that repeats with no gap, soft pads and a slow melody',
  },
};
