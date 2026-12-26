import { HIJAZ_SONGS } from './songs/hijaz';
import { KHALEEJI_SONGS } from './songs/khaleeji';
import { MAQSUM_SONGS } from './songs/maqsum';
import { CREDITS, OWN_IT, type MadeFor } from './types';

// One page for the Arabic sounds, written for /ar first: the maqsum, khaleeji and Hijaz pages in one. Each
// before-and-after is real: the second track of a pair is the first one after one request.
export const ARABIC_MUSIC: MadeFor = {
  id: 'arabic-music',
  path: '/make/arabic-music',
  name: 'Arabic music',
  blurb: 'Maqsum and khaleeji beats, and melodies in maqam Hijaz, on recorded oud, ney and darbuka.',
  title: 'Arabic music maker: maqsum, khaleeji, maqam Hijaz',
  description:
    'Make Arabic music on recorded darbuka, oud and ney. A maqsum beat, a khaleeji groove or a melody in maqam Hijaz. Change each part by asking.',
  h1: 'Arabic music, on a real oud, ney and darbuka',
  h1Tail: 'on a real oud, ney and darbuka',
  theme: 'drum-machine',
  intro: [
    'Ask for a maqsum beat, a khaleeji groove with claps, or a melody in maqam Hijaz. Shawarma plays it on recorded Arabic instruments.',
    'Then ask for "an oud line in Hijaz on top". The oud comes in, and the beat stays as it was.',
  ],
  songsHeading: 'The same beat, with an oud',
  songs: MAQSUM_SONGS,
  more: [
    { heading: 'A khaleeji groove', text: 'A Gulf beat on the darbuka, with handclaps on the off-beats. Then the same groove with an oud and a bass.', songs: KHALEEJI_SONGS },
    { heading: 'A melody in maqam Hijaz', text: 'First on a ney. Then the same notes on an oud, with a darbuka.', songs: HIJAZ_SONGS },
  ],
  points: {
    heading: 'How they work',
    items: [
      { icon: '🪘', title: 'Maqsum', text: 'Dum, tek, rest, tek, dum, rest, tek, rest. Dum is the low stroke in the middle of the drum, tek the high stroke at the rim.' },
      { icon: '👏', title: 'Khaleeji', text: 'Claps on the off-beats carry the groove, as at a Gulf party, with the riq’s jingles on top.' },
      { icon: '🎶', title: 'Maqam Hijaz', text: 'On D: D, E flat, F sharp, G, A, B flat, C. The wide step from E flat to F sharp gives it its sound.' },
    ],
  },
  asks: ['add an oud line in Hijaz on top', 'make it a saidi beat', 'faster, about 120 BPM, for a wedding', 'move the melody to maqam Nahawand', 'play it on a ney'],
  faq: [
    { q: 'Are the instruments recorded?', a: 'Yes. The darbuka, the riq, the oud and the ney are recordings of real instruments. Each drum stroke is its own recording: dum, tek, ka and slap.' },
    { q: 'Which rhythms can I ask for?', a: 'Maqsum, khaleeji, saidi and others. Ask for another rhythm, or for faster or slower, and only the drums change.' },
    { q: 'Which maqams can I ask for?', a: 'Hijaz, Nahawand and Kurd work on any note, since they need no quarter tones. Ask for the maqam and its first note, like "Hijaz on G".' },
    { q: 'Does it have singing?', a: 'No. Shawarma makes instrumental music only.' },
    { q: 'Can I use the music in my videos?', a: `${OWN_IT} ${CREDITS}` },
  ],
  box: {
    heading: 'Make your Arabic track',
    text: 'Your request is already typed in. Change the words, or press the button.',
    request: 'A maqsum beat on darbuka and riq, 100 BPM, with an oud in maqam Hijaz',
  },
};
