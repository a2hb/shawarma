import { FREE_TRIAL_REPLIES } from '../faq';
import { DEFAULT_PRICES, STUDIO_PRICES } from '../proPrices';
import { GROOVE_SONGS } from './songs/house-groove';
import { KEEP_SONGS } from './songs/keep';
import { CREDITS, OWN_IT, type MadeFor } from './types';

// One song, then the same song after two requests: what "keep shaping it" sounds like.
const drums = (lpf: string) => `const drums = s("bd ~ ~ bd ~ ~ sd ~, [~ hh]*4")${lpf}.gain(.4)`;
const chords = `const keys = note("<[a2,e3,g3,c4] [f2,c3,e3,a3] [c3,g3,b3,e4] [g2,d3,f3,b3]>")
  .s("gm_epiano1").gain(.32).room(.4)`;
const melody = `const melody = note("<[e5 ~ c5 ~] [a4 ~ c5 e5] [g5 ~ e5 ~] [d5 ~ b4 ~]>")
  .s("vibraphone").gain(.24).delay(.25)`;

const first = `setcpm(24) // 96 BPM, A minor

${drums('')}
const bass = note("<a2 f2 c3 g2>").s("triangle").lpf(800).gain(.4)
${chords}
${melody}

arrange(
  [4, stack(keys, melody)],
  [8, stack(drums, bass, keys, melody)],
)
`;

const deeper = `setcpm(24) // 96 BPM, A minor

${drums('')}
// deeper: an octave down, a darker filter, a little louder
const bass = note("<a1 f1 c2 g1>").s("sawtooth").lpf(300).gain(.5)
${chords}
${melody}

arrange(
  [4, stack(keys, melody)],
  [8, stack(drums, bass, keys, melody)],
)
`;

const slower = `setcpm(20) // slower: 80 BPM, A minor

${drums('.lpf(3000)')}
const bass = note("<a1 f1 c2 g1>").s("sawtooth").lpf(300).gain(.5)
${chords}
${melody}
// a new part: strings under the chords
const strings = note("<[a3,c4,e4] [f3,a3,c4] [g3,c4,e4] [g3,b3,d4]>")
  .s("gm_string_ensemble_1").attack(.5).release(1).gain(.2)

arrange(
  [4, stack(keys, melody, strings)],
  [8, stack(drums, bass, keys, melody, strings)],
)
`;

// What this page says about Suno.
//  - a full track with vocals and lyrics from one prompt: suno.com (its questions)
//  - one section edited from a sentence: suno.com/blog/introducing-v6
//  - the chat helper is in Studio, on the $30 plan only: suno.com/studio, Suno's release notes
//  - Pro is $10 a month, with the parts as separate files; 20 downloads a month: suno.com/pricing,
//    suno.com/blog/suno-updates-tos
//  - MIDI is in Studio, on the $30 plan: suno.com/studio, suno.com/pricing
//  - downloads: Free "No monthly song downloads", Pro ($10) 20 a month, Premier ($30) 60 a month: suno.com/pricing,
//    read
// And about Udio: its prices and its downloads, with the day they were read.
//  - Free 10 credits a day and 100 a month, Standard $10, Pro $30: Udio's pricing page, read
//  - downloads turned off at the end of October 2025 with its Universal Music deal, a 48-hour window from 3 November
//    2025, then off again: UDIO_DOWNLOADS_NEWS; https://help.udio.com/en/articles/12683565 ("downloading of audio,
//    video, and stems has been disabled"), read
// Shawarma: Pro downloads WAV and MP3 with no monthly count (server/src/http/hosted.ts canExportSong: a plan check).
const PRO = `$${DEFAULT_PRICES.month}`;

/** The news report of Udio turning off downloads, and the 48-hour window after it. */
export const UDIO_DOWNLOADS_NEWS = 'https://www.digitalmusicnews.com/2025/10/31/udio-umg-deal-downloads-resumed-48-hours/';

export const SUNO_ALTERNATIVE: MadeFor = {
  id: 'suno-alternative',
  path: '/suno-alternative',
  name: 'Suno and Udio alternative',
  blurb: 'Instrumentals you change one part at a time.',
  title: 'Suno and Udio alternative for instrumentals you edit',
  description:
    'A Suno and Udio alternative for instrumentals. Make music with no vocals and keep changing it: a deeper bass, slower drums, a new part. Free to start.',
  h1: 'The Suno and Udio alternative for instrumentals you can edit',
  h1Tail: 'instrumentals you can edit',
  theme: 'brand',
  intro: [],
  facts: {
    label: 'Three facts',
    items: [
      { tag: '1 · No singing', head: 'Instrumental only. No vocals.', text: 'If you need a singer, Suno is the better tool. Shawarma is for music under a video, a game or your own voice.' },
      { tag: '2 · Exact changes', head: 'Change one part; the rest stays.', text: 'Suno can edit one section from a sentence (since 9 September 2026). Here only the part you name changes, and you hear it while the track plays.' },
      { tag: '3 · Price', head: `Shawarma Pro: ${PRO} a month.`, text: 'Suno’s chat helper is in Studio, on its $30 plan (since 13 August 2026). Suno Pro is $10 a month, with 20 downloads a month since 3 September 2026.' },
    ],
    checked: 'Facts checked on 9 and 10 November 2026. Source: Suno’s own pricing page, Studio page and blog.',
  },
  songsHeading: 'One track, changed twice',
  songs: [
    { own: { id: 'made-suno-first', emoji: '🎹', name: 'The first version', sound: 'keys, vibraphone, soft drums', code: first, clipFrom: 4 } },
    { own: { id: 'made-suno-deeper', emoji: '🔉', name: 'A deeper bass', sound: 'the same track, bass an octave down', ask: 'make the bass deeper', code: deeper, clipFrom: 4 } },
    { own: { id: 'made-suno-slower', emoji: '🎻', name: 'Slower, with strings', sound: '80 BPM, strings under the chords', ask: 'slower drums, and add strings', code: slower, clipFrom: 4 } },
  ],
  compare: [{
    heading: 'Suno and Shawarma side by side',
    them: 'Suno',
    us: 'Shawarma',
    rows: [
      { what: 'What you get', them: 'A finished track with vocals and lyrics', us: 'An instrumental, no vocals' },
      { what: 'Change one part', them: 'One section is edited, from a sentence', since: 'since 9 September 2026', us: 'Only the part you name changes, while the track plays; the rest stays the same' },
      { what: 'Parts', them: 'Separate parts as files, on the paid plans', us: 'Drums, bass, chords and melody, each one editable' },
      { what: 'Chat that changes the track', them: 'In Studio, on the $30 plan', since: 'since 13 August 2026', us: `${FREE_TRIAL_REPLIES} free changes a week, then Pro at ${PRO} a month` },
      { what: 'Downloads', them: 'None on Free, 20 a month on Pro, 60 a month on Premier ($30 a month)', since: 'read on 17 November 2026', us: '3 MP3s a month on Free. Every track as WAV and MP3 with Pro, with no monthly count' },
      { what: 'Inside the track', them: 'Audio; MIDI in Studio, on the $30 plan', us: 'Code you can open and edit, or never look at' },
    ],
    checked: 'Suno’s own pages were read on 10 November 2026, and its downloads on 17 November 2026.',
  }, {
    heading: 'Udio and Shawarma side by side',
    text: 'Udio turned off downloads at the end of October 2025, after its deal with Universal Music. In November 2025 they came back for 48 hours, then they were turned off again.',
    them: 'Udio',
    us: 'Shawarma',
    rows: [
      { what: 'Free plan', them: '10 credits a day, 100 a month', us: `Make, edit and share tracks, with ${FREE_TRIAL_REPLIES} free changes in the chat every week` },
      { what: 'Paid plans', them: 'Standard $10 a month, Pro $30 a month', us: `Pro ${PRO} a month, Studio $${STUDIO_PRICES.month} a month` },
      { what: 'Downloads', them: 'Turned off since the end of October 2025', since: 'still off on 17 November 2026', us: 'WAV and MP3 with Pro, kept for good' },
    ],
    checked: 'Udio’s prices were read on its pricing page on 10 November 2026. Its downloads were read on its help center on 17 November 2026.',
    link: { href: UDIO_DOWNLOADS_NEWS, text: 'Source: Digital Music News, 31 October 2025' },
  }],
  // the tracks with Arabic sounds the site already has a recording of (the starting track and the drums guide's beat)
  more: [{
    heading: 'Tracks with Arabic sounds',
    songs: [
      { template: 'maqam', emoji: '🪘', name: 'Maqam groove', sound: 'Darbuka drums in the maqsum rhythm under a melody in Hijaz.' },
      { snippet: 'maqsum', emoji: '🥁', name: 'Maqsum beat', sound: 'darbuka alone: dum and tek, 110 BPM' },
    ],
  }],
  kept: [...GROOVE_SONGS, ...KEEP_SONGS],
  points: {
    heading: 'When Shawarma is the better choice',
    items: [
      { icon: '🎧', title: 'You need an instrumental', text: 'Background music, a beat, a loop for a game or a video. No vocals to remove.' },
      { icon: '🔧', title: 'You want to fix one thing', text: 'The drums are too busy, the bass is too thin. Ask for that one change, not a new track.' },
      { icon: '📖', title: 'You want to learn', text: 'Every track is code you can open. See how the beat is made and change a number yourself.' },
    ],
  },
  asks: ['make the bass deeper', 'slower drums', 'add strings under the chords', 'take the melody out for the first eight bars', 'make it two minutes long'],
  faq: [
    { q: 'Can Shawarma make music with vocals?', a: 'No. Shawarma makes instrumentals only. If you need singing, Suno is the better tool. If you need music under a video, a game or your own voice, Shawarma is made for that.' },
    { q: 'How is changing a track different here?', a: 'You ask for one change, like a deeper bass, and only that part changes. The track keeps playing, so you hear the change at once. Suno can edit one section from a sentence since 9 September 2026.' },
    { q: 'Can I download my tracks and keep them?', a: 'Yes. On Free you download 3 MP3s a month, with a credit line in the file. With Pro you download every track as WAV and MP3, with no monthly count. If you cancel Pro, the files you downloaded stay yours.' },
    { q: 'Can I use the music in my videos?', a: `${OWN_IT} ${CREDITS}` },
    { q: 'Is it free?', a: `Making, editing and sharing tracks is free. Download 3 MP3s a month. WAV and more changes come with Pro. You get ${FREE_TRIAL_REPLIES} free changes in the chat every week.` },
  ],
  box: {
    heading: 'Make an instrumental, then change it',
    text: 'Your request is already typed in. Change the words, or press the button.',
    request: 'Chill instrumental with a deep bass, soft drums and warm keys',
  },
};
