import type { MadeFor } from './types';

// The loudness checker: measures the visitor's own files and brings them to one level, in the browser
// (landing/filetools; the levels and where they come from: filetools/targets.ts). People search "lufs meter online",
// "normalize audio online"; games and videos need every file at one level.
export const LOUDNESS: MadeFor = {
  id: 'loudness',
  path: '/tools/loudness',
  name: 'Loudness checker',
  blurb: 'See the LUFS of your files and make them match.',
  title: 'Loudness checker: LUFS online, and make files match',
  description:
    'Drop up to 20 sound files. See the loudness (LUFS) and the peak of each, bring them all to one level, and download. Free, no upload.',
  h1: 'All your sounds at one level',
  h1Tail: 'at one level',
  theme: 'mixer',
  intro: [
    'One track is too loud, the next too quiet. Drop them all in and see how loud each one really is.',
    'Pick a level for music apps, podcasts, games or TV. Every file is brought to it, and you download them together.',
  ],
  fileTool: 'level',
  songsHeading: 'Made here, already at one level',
  songs: [
    { template: 'maqam', emoji: '🪘', name: 'Maqam groove', sound: 'darbuka under a melody in Hijaz' },
    { template: 'house', emoji: '🪩', name: 'House', sound: 'a steady club beat' },
  ],
  sections: [{
    id: 'mf-levels',
    heading: 'Which level to pick',
    table: {
      head: ['Level', 'Where it fits', 'Why'],
      rows: [
        ['-14 LUFS', 'Music apps', 'Spotify plays music at this level.'],
        ['-16 LUFS', 'Podcasts', 'Apple asks podcasts for this level.'],
        ['-18 LUFS', 'Under a game or a voice', 'Our advice: it leaves room for other sounds.'],
        ['-23 LUFS', 'European TV', 'The EBU R 128 rule.'],
      ],
    },
  }],
  points: {
    heading: 'How it works',
    steps: true,
    items: [
      { icon: '📂', title: 'Drop your files', text: 'Up to 20 at once, 10 minutes each. They are read on your device and never uploaded.' },
      { icon: '📏', title: 'See the numbers', text: 'The loudness as people hear it, and the highest peak, for each file.' },
      { icon: '⬇️', title: 'Download them matched', text: 'One WAV, or a zip with all of them. No peak goes over -1 dB.' },
    ],
  },
  asks: ['make the drums quieter', 'more bass', 'a softer version for the menu', 'the same mood, but calmer', 'make the melody louder'],
  faq: [
    { q: 'What is LUFS?', a: 'A number for how loud a sound feels over its whole length. Closer to zero is louder: -14 is louder than -23.' },
    { q: 'How is it measured?', a: 'With ITU-R BS.1770, the method that music apps and TV use. Peaks between the samples are counted too.' },
    { q: 'Does it harm the sound?', a: 'Turning a file down changes nothing else. Turning it up can push peaks too high; those moments are held down, and the page tells you.' },
    { q: 'Are my files uploaded?', a: 'No. Your browser does the work on your device. The sound and the names are never sent.' },
    { q: 'Is it free?', a: 'Yes, with no sign-up. It has no limit, because your own device does the work.' },
  ],
  box: {
    heading: 'Or make a track at the right level',
    text: 'Every track made here comes out at an even level. An AI writes the notes, and you change any part by asking.',
    request: 'Quiet background music for a video with a voice, soft piano and light percussion',
  },
};
