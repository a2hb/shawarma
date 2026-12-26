import { AMBIENT_SONGS } from './songs/ambient';
import { MEDITATION_SONGS } from './songs/meditation';
import { STUDY_SONGS } from './songs/study-with-me';
import { CREDITS, OWN_IT, type MadeFor } from './types';

export const LOFI_STUDY_MUSIC: MadeFor = {
  id: 'lofi-study-music',
  path: '/make/lofi-study-music',
  name: 'Lofi and calm music',
  blurb: 'Lofi, ambient and slow music to study, rest or sleep to.',
  title: 'Lofi generator: lofi, ambient and calm study music',
  description:
    'Make lofi beats, ambient and calm music to study, rest or sleep to. Describe the mood, then ask for warmer keys, slower drums or rain. Free to start.',
  h1: 'Lofi, study and calm music, made your way',
  h1Tail: 'made your way',
  theme: 'lofi',
  intro: [
    'Describe the mood you want to study in, and Shawarma makes a lofi beat for it. It plays in your browser for as long as you need.',
    'Too busy? Ask for fewer drums. For sleep, ask for none. You hear every change while the music plays.',
  ],
  songsHeading: 'Two more to study to',
  songs: [
    {
      // a former home-page one-tap song: it keeps its id (its recording, and /open?example= links already sent)
      own: {
        id: 'quick-late-night',
        emoji: '🌙',
        name: 'Late-night lofi',
        sound: 'warm keys, soft drums, vinyl crackle',
        clipFrom: 4,
        code: `setcpm(18.75) // 75 BPM, lo-fi for late at night

const drums = s("bd ~ ~ bd ~ ~ ~ ~, ~ ~ sd ~, [~ hh]*4").gain(.4).lpf(3000)
const keys = note("<[d3,f3,a3,c4] [g2,bb2,d3,f3] [c3,e3,g3,b3] [a2,c3,e3,g3]>")
  .s("piano").lpf(1400).gain(.3).room(.5)
const bass = note("<d2 g1 c2 a1>").s("triangle").lpf(500).gain(.5)
const crackle = s("white").struct("[x ~ ~ x ~ x ~ ~]*2").hpf(6000).decay(.01).sustain(0).gain(.03)

arrange(
  [4, stack(keys, bass, crackle)],           // keys and vinyl
  [8, stack(drums, keys, bass, crackle)],    // the drums come in
)
`,
      },
    },
    {
      // a former home-page one-tap song: it keeps its id (its recording, and /open?example= links already sent)
      own: {
        id: 'quick-study',
        emoji: '📚',
        name: 'Study focus',
        sound: 'calm piano, no drums to start',
        clipFrom: 4,
        code: `setcpm(20) // 80 BPM, calm piano for studying

const chords = note("<[c3,g3,e4] [a2,e3,c4] [f2,c3,a3] [g2,d3,b3]>")
  .s("piano").release(2).gain(.32).room(.6)
const melody = note("<[e5 ~ g5 ~] [c5 ~ ~ e5] [a4 ~ c5 ~] [b4 ~ d5 ~]>")
  .s("piano").gain(.22).room(.7).delay(.25)
const hats = s("[~ hh]*4").gain(.08)

arrange(
  [4, chords],                         // just the chords
  [8, stack(chords, melody, hats)],    // the melody comes in
)
`,
      },
    },
    {
      own: {
        id: 'made-lofi-rain',
        emoji: '🌧️',
        name: 'Rain on the window',
        sound: 'electric piano, vibraphone and rain',
        clipFrom: 4,
        code: `setcpm(21) // 84 BPM, lofi with rain, A minor

const rain = s("pink").hpf(1500).lpf(5000).gain(.04)
const drums = s("bd ~ ~ ~ ~ bd ~ ~, ~ ~ sd ~, [~ hh]*4").gain(.34).lpf(2500)
const keys = note("<[a2,e3,g3,c4] [f2,c3,e3,a3] [d3,f3,a3,c4] [e2,b2,d3,g#3]>")
  .s("gm_epiano1").lpf(2000).gain(.32).room(.4)
const bass = note("<a1 f1 d2 e1>").s("triangle").lpf(500).gain(.45)
const melody = note("<[e4 ~ ~ c5] [~ a4 ~ ~] [f4 ~ a4 ~] [g#4 ~ ~ ~]>").s("vibraphone").gain(.22).delay(.3)

arrange(
  [4, stack(rain, keys, bass)],                  // rain and keys
  [8, stack(rain, drums, keys, bass, melody)],   // the beat comes in
)
`,
      },
    },
  ],
  more: [
    { heading: 'No beat: ambient, meditation and sleep', text: 'Long pads, a singing bowl, slow piano, water and rain. Low tempos and no sudden sounds.', songs: [...AMBIENT_SONGS, ...MEDITATION_SONGS] },
    { heading: 'For a study-with-me video', text: 'Quiet enough to stay out of the way. Then the same track after one request, with recorded rain under it.', songs: STUDY_SONGS },
  ],
  points: {
    heading: 'Made for focus',
    items: [
      { icon: '🤫', title: 'No words to distract you', text: 'Instrumentals only. Nothing to sing along to.' },
      { icon: '⏳', title: 'As long as you need', text: 'It plays as long as the page is open. Or ask for a longer track with more sections.' },
      { icon: '🌧️', title: 'Your own mood', text: 'Rain, a cafe, a slow night drive. Describe it and change it until it fits.' },
    ],
  },
  asks: ['add rain', 'make the drums softer', 'slower, about 70 BPM', 'warmer keys, less bright', 'take the drums out, for sleep'],
  faq: [
    { q: 'Is it free?', a: 'Yes, you can make, play and share lofi tracks for free. You download 3 MP3s a month. WAV and more changes come with Pro.' },
    { q: 'Can I make it longer?', a: 'Yes. The track keeps playing on repeat. Or ask for a longer track with a few sections, so it repeats less.' },
    { q: 'Can it play all night?', a: 'It plays on repeat as long as the page is open. To play it on your phone, download the MP3. Free has 3 a month, and Pro has every track.' },
    { q: 'Can it fill a 25-minute study session?', a: 'Ask for a track a few minutes long with no ending, so it loops. Then loop it in your video editor for the whole session.' },
    { q: 'Can I use the music in my videos?', a: `${OWN_IT} ${CREDITS}` },
    { q: 'Do I need to know music?', a: 'No. Say what you want to hear in your own words, then ask for changes the same way.' },
  ],
  box: {
    heading: 'Make your own study music',
    text: 'A lofi beat is already typed in. Change the mood, or press the button.',
    request: 'Lofi beat for studying, warm keys and rain',
  },
};
