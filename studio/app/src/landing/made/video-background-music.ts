import { PODCAST_SONGS } from './songs/podcast';
import { RAMADAN_SONGS } from './songs/ramadan';
import { TIKTOK_SONGS } from './songs/tiktok';
import { YOUTUBE_SONGS } from './songs/youtube';
import { CREDITS, OWN_IT, type MadeFor } from './types';

const [chapters, tutorial, review] = YOUTUBE_SONGS;
const [hook, loop, reveal] = TIKTOK_SONGS;
const [upbeat, bed, news] = PODCAST_SONGS;

export const VIDEO_BACKGROUND_MUSIC: MadeFor = {
  id: 'video-background-music',
  path: '/make/video-background-music',
  name: 'Video background music',
  blurb: 'Music for YouTube, TikTok, a podcast or a Ramadan video.',
  title: 'Background music for videos: YouTube, TikTok, podcasts',
  description:
    'Make instrumental background music for YouTube, TikTok and podcasts. Set the mood and the length, change any part by asking, and use it in your videos.',
  h1: 'Background music for your videos',
  h1Tail: 'for your videos',
  theme: 'editor',
  intro: [
    'Describe your video, and Shawarma makes music to go under it. Bright for a travel vlog, calm for a tutorial, big for an intro.',
    'It is an instrumental, so it never talks over you. Ask for it quieter, shorter, slower, or with a drop right on your cut.',
  ],
  songsHeading: 'Two more to try',
  songs: [
    {
      own: {
        id: 'made-video-vlog',
        emoji: '✈️',
        name: 'Travel vlog',
        sound: 'bright guitar, claps and bass',
        clipFrom: 4,
        code: `setcpm(28) // 112 BPM, C major, bright and light

const drums = s("bd ~ ~ bd ~ ~ bd ~, ~ cp ~ cp, sh*8").gain(.34)
const guitar = note("<[c4,e4,g4] [a3,c4,e4] [f3,a3,c4] [g3,b3,d4]>")
  .s("gm_acoustic_guitar_nylon").struct("x ~ x x ~ x x ~").gain(.4)
const bass = note("<[c2 ~ c2 g2] [a1 ~ a1 e2] [f1 ~ f1 c2] [g1 ~ g1 d2]>").s("gm_electric_bass_finger").gain(.42)
const bells = note("<[e5 g5 ~ c6] [~ e5 ~ a5] [c5 f5 ~ a5] [d5 ~ b5 ~]>").s("glockenspiel").gain(.18).delay(.2)

arrange(
  [4, stack(guitar, bass)],                 // the opening shot
  [8, stack(drums, guitar, bass, bells)],   // on the road
)
`,
      },
    },
    {
      own: {
        id: 'made-video-explainer',
        emoji: '💡',
        name: 'Calm explainer',
        sound: 'soft plucks and a pad, out of the way',
        clipFrom: 4,
        code: `setcpm(23.75) // 95 BPM, D major, quiet under a voice

const pad = note("<[d3,f#3,a3] [b2,d3,f#3] [g2,b2,d3] [a2,c#3,e3]>").s("gm_pad_warm").attack(.5).release(1.5).gain(.2)
const pluck = note("<[d4 a4 f#4 a4]*2 [b3 f#4 d4 f#4]*2 [g3 d4 b3 d4]*2 [a3 e4 c#4 e4]*2>")
  .s("triangle").decay(.15).sustain(0).gain(.22).delay(.25)
const drums = s("bd ~ ~ ~, ~ rim ~ ~, [~ hh]*4").gain(.24)

arrange(
  [4, stack(pad, pluck)],          // the intro
  [8, stack(pad, pluck, drums)],   // the explanation
)
`,
      },
    },
    {
      own: {
        id: 'made-video-intro',
        emoji: '🎬',
        name: 'Big intro',
        sound: 'strings, piano and deep drums',
        clipFrom: 2,
        code: `setcpm(22.5) // 90 BPM, C minor, for an opening title

const strings = note("<[c3,g3,eb4] [ab2,eb3,c4] [eb3,bb3,g4] [bb2,f3,d4]>").s("gm_string_ensemble_1").attack(.6).gain(.3)
const keys = note("<[c5 ~ g4 ~] [eb5 ~ c5 ~] [g5 ~ eb5 ~] [f5 ~ d5 ~]>").s("piano").gain(.3).room(.6)
const drums = s("bd ~ ~ ~ bd ~ ~ ~, ~ ~ ~ ~ [sd,lt] ~ ~ ~, <~ ~ ~ cr>").gain(.48).room(.5)
const bass = note("<c2 ab1 eb2 bb1>").s("sawtooth").lpf(300).gain(.35)

arrange(
  [2, stack(strings)],                      // fade in
  [8, stack(strings, keys, drums, bass)],  // the title
)
`,
      },
    },
  ],
  sections: [
    {
      id: 'mf-kinds',
      heading: 'What is it for?',
      cards: [
        { title: 'YouTube', text: 'Ask for an intro, a section for each chapter and an outro, at the lengths your video needs. Then ask for it quieter where you talk.' },
        { title: 'TikTok', text: 'Ask for the best part in the first second, and a drop right on your cut. 15, 30 or 60 seconds, with an ending or as a loop.' },
        { title: 'Podcast', text: 'Ask for a short intro that ends on a last chord as your voice comes in. Then a quiet bed to talk over, and an outro from the same tune.' },
        { title: 'Ramadan video', text: 'Ask for calm music on a recorded oud and ney. If you want a gentle beat, ask for a soft riq and darbuka.' },
      ],
    },
  ],
  more: [
    { heading: 'For YouTube, TikTok and a podcast', songs: [chapters, hook, upbeat, bed] },
    { heading: 'For a Ramadan video', text: 'A recorded oud and ney in maqam Nahawand. Then the same music after one request, with soft drums.', songs: RAMADAN_SONGS },
  ],
  kept: [tutorial, review, loop, reveal, news],
  points: {
    heading: 'Made for video',
    items: [
      { icon: '🎙️', title: 'Under your voice', text: 'Instrumentals only, and you can ask for it quieter or simpler where you talk.' },
      { icon: '⏱️', title: 'The right length', text: 'Ask for 30 seconds for a short, or three minutes for a vlog, with an ending.' },
      { icon: '🎬', title: 'Yours to use', text: `${OWN_IT} ${CREDITS}` },
    ],
  },
  asks: ['make it exactly 30 seconds with an ending', 'quieter while I talk', 'add a drop at 0:15', 'make an outro from the same tune', 'take the drums out for the intro'],
  faq: [
    { q: 'Can I use it in my YouTube and TikTok videos?', a: `${OWN_IT} ${CREDITS}` },
    { q: 'Can it fit the length of my video?', a: 'Yes. Ask for an exact length, like "3 minutes with an ending" or "15 seconds". Or ask for one section to be longer or shorter.' },
    { q: 'Can I get a podcast intro and an outro that match?', a: 'Yes. Make the intro, then ask for an outro from the same tune. Every version is saved.' },
    { q: 'Can I make a TikTok video with it here?', a: 'Yes. Shawarma can make a short video of your track for TikTok, on Free too.' },
    { q: 'How do I get the audio file?', a: 'On Free you download 3 MP3s a month. With Pro you download every track as WAV and MP3, ready for your video editor.' },
  ],
  box: {
    heading: 'Make music for your next video',
    text: 'A travel vlog is already typed in. Describe your video, or press the button.',
    request: 'Bright, upbeat background music for a travel vlog',
  },
};
