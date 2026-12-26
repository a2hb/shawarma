import { badgeSnippet } from '@shawarma/shared';
import { ARABIC_SETS } from '../../projects/sets';
import { MENU_SONGS } from './songs/game-menu';
import { WIN_SONGS } from './songs/level-complete';
import { CREDITS, OWN_IT, type MadeFor } from './types';

export const GAME_MUSIC: MadeFor = {
  id: 'game-music',
  path: '/make/game-music',
  name: 'Game music',
  blurb: 'Music that repeats cleanly, for indie games.',
  title: 'AI game music maker: clean loops for indie games',
  description:
    'Make music for your indie game: menu and level loops that repeat cleanly, boss fights, win jingles. Change each part by asking. You own what you make.',
  h1: 'Game music that loops cleanly',
  h1Tail: 'loops cleanly',
  theme: 'pixel',
  intro: [
    'Describe the level, and Shawarma makes a loop for it. Every part is made of whole bars. So the end runs straight back into the start, with no gap and no click.',
    'Every part is separate: drums, bass, chords, melody. Ask for a faster boss version, or take the melody out for a menu. Or add a part when the player finds the key.',
  ],
  songsHeading: 'Two more loops',
  songs: [
    {
      own: {
        id: 'made-game-level',
        emoji: '🕹️',
        name: 'Level one',
        sound: 'chiptune, square lead, a 4-bar loop',
        clipFrom: 0,
        code: `setcpm(35) // 140 BPM, C major, a level that loops every 4 bars

const drums = s("bd ~ sd ~, hh*8").gain(.36)
const bass = note("<[c2 c3]*4 [a1 a2]*4 [f1 f2]*4 [g1 g2]*4>").s("triangle").gain(.45)
const lead = note("<[e5 g5 c6 g5 e5 g5 c6 e6] [e5 a5 c6 a5 e5 a5 c6 e6] [f5 a5 c6 a5 f5 a5 c6 f6] [g5 b5 d6 b5 g5 b5 d6 g6]>")
  .s("square").decay(.1).sustain(.3).lpf(3000).gain(.11)

stack(drums, bass, lead)
`,
      },
    },
    {
      own: {
        id: 'made-game-boss',
        emoji: '🐉',
        name: 'Boss fight',
        sound: '160 BPM, strings, toms and a fast lead',
        clipFrom: 4,
        code: `setcpm(40) // 160 BPM, E minor, a boss fight

const drums = s("bd*4, ~ sd ~ sd, hh*8, <~ ~ ~ [lt mt ht ht]>").gain(.4)
const bass = note("<[e1 e2]*4 [c2 c3]*4 [d2 d3]*4 [b1 b2]*4>").s("sawtooth").lpf(700).decay(.12).sustain(.2).gain(.28)
const strings = note("<[e3,g3,b3] [c3,e3,g3] [d3,f#3,a3] [b2,d#3,f#3]>").s("gm_string_ensemble_1").gain(.28)
const lead = note("<[e5 ~ b4 e5 g5 ~ f#5 e5] [e5 ~ c5 e5 g5 ~ a5 g5] [f#5 ~ d5 f#5 a5 ~ g5 f#5] [d#5 ~ b4 d#5 f#5 ~ ~ ~]>")
  .s("square").lpf(2500).decay(.1).sustain(.4).gain(.11)

arrange(
  [4, stack(drums, bass, strings)],         // it wakes up
  [8, stack(drums, bass, strings, lead)],   // the fight
)
`,
      },
    },
    {
      own: {
        id: 'made-game-village',
        emoji: '🏡',
        name: 'Cozy village',
        sound: 'marimba, flute and a soft shaker',
        clipFrom: 4,
        code: `setcpm(25) // 100 BPM, F major, a cozy village

const marimba = note("<[f3 a3 c4 a3]*2 [d3 f3 a3 f3]*2 [bb2 d3 f3 d3]*2 [c3 e3 g3 e3]*2>").s("marimba").gain(.38)
const bass = note("<f2 d2 bb1 c2>").s("gm_electric_bass_finger").gain(.45)
const drums = s("[~ rim]*2, sh*8").gain(.22)
const tune = note("<[c5 ~ a4 c5] [d5 ~ c5 a4] [bb4 ~ d5 f5] [e5 ~ ~ ~]>").s("gm_flute").gain(.26).room(.4)

arrange(
  [4, stack(marimba, bass)],               // morning
  [8, stack(marimba, bass, drums, tune)],  // the market opens
)
`,
      },
    },
  ],
  sections: [
    {
      id: 'mf-engines',
      heading: 'Ready for your game engine',
      text: 'With Pro, “For games” gives you one zip. It has music for the menu, the level and the boss, and an intro. Three levels go from calm to fight. Four short sounds say win, lose, pick-up and level-up. For a web game there is a small player.',
      cards: [
        { title: 'Godot', text: 'One script loops the files, changes the level on the bar line and plays the short sounds. For Godot 4.3 or later. New: we have not run it in Godot yet, so tell us if something does not work.', lines: '$Music.set_level("fight")\n$Music.play_short("win")' },
        { title: 'Unity', text: 'The same in one C# script, on Unity’s own audio clock. For Unity 2021.3 or later. New: we have not run it in Unity yet.', lines: 'music.SetLevel("fight");\nmusic.PlayShort("win");' },
        { title: 'FMOD and Wwise', text: 'File names that both tools take. A tempo sheet (CSV) has the tempo, bars, repeat points and key of each file.' },
      ],
      link: { href: '/game/example.html', text: 'Hear the web player' },
    },
    {
      id: 'mf-papers',
      heading: 'What your store page needs',
      cards: [
        { title: 'A rights certificate', text: 'It says where the track may be used, on which plan and from which day. The credit line is on it when one is needed. It says that an AI writes the notes. Anyone can check it by its number.' },
        { title: 'Text about AI', text: 'Steam and itch.io ask how you used AI. The zip has an answer to start from, for the music.' },
        { title: 'A badge, if you like it', text: 'For your game’s page or its credits. It is your choice. On Free, a free game still needs its credit line.', badge: true, lines: badgeSnippet('light') },
      ],
      link: { href: '/certificate', text: 'Check a certificate' },
    },
  ],
  more: [{
    heading: 'Menus, the pause screen and the win',
    text: 'A title screen loop, then the same loop with fewer parts for the pause screen. Then a level-complete jingle with a calm loop for the results.',
    songs: [...MENU_SONGS, ...WIN_SONGS],
  }, {
    heading: 'Arabic music for a whole game',
    text: 'Five ready sets. Each has a menu, a level, a boss, a win and a lose. In a set, every scene plays one melody in one maqam. Rast, Bayati and Saba have their quarter tones. You hear the level here. Make it yours to get every scene.',
    songs: ARABIC_SETS.map((s, i) => ({ own: { id: s.id, emoji: ['🧺', '🐪', '🏰', '⚔️', '🌙'][i], name: s.name.en, sound: s.sound.en, clipFrom: 8, code: s.code } })),
  }],
  points: {
    heading: 'Made for indie games',
    items: [
      { icon: '🔁', title: 'Loops that repeat cleanly', text: 'Every part is made of whole bars, so the track comes back round on the beat.' },
      { icon: '🎚️', title: 'Parts you can switch', text: 'Drums, bass, chords and melody are separate. Keep one version with all of them and one without the melody.' },
      { icon: '🗝️', title: 'Yours to use', text: `${OWN_IT} ${CREDITS}` },
    ],
  },
  asks: ['make a faster version for the boss', 'a quieter version for the pause screen', 'make it sound like an old 8-bit game', 'add strings for the last level', 'a sad version of the win jingle for game over'],
  faq: [
    { q: 'Does it repeat without a gap?', a: 'Yes. Every part is made of whole bars, so the end runs straight back into the start. Download it as WAV and set it to loop in your game engine. The game files also have a script for Godot and one for Unity.' },
    { q: 'Can I get a pause screen version?', a: 'Yes. Ask for a quieter version for the pause screen. Only the parts you name change. Both versions keep the same length, so they fit together.' },
    { q: 'How long is a level complete jingle?', a: 'Usually one or two bars, two to four seconds. Ask for "shorter" or "longer", and only the jingle changes. Play it once when the level ends, then start the results loop.' },
    { q: 'Can I use the music in my game?', a: `${OWN_IT} ${CREDITS}` },
    { q: 'Can I get each part on its own?', a: 'Yes. Ask for a version with only the drums and bass, or without the melody, and download each one. Every version is saved.' },
    { q: 'How do I get the audio file?', a: 'On Free you download 3 MP3s a month. With Pro you download every track as WAV and MP3.' },
  ],
  box: {
    heading: 'Make the music for your game',
    text: 'A platformer level is already typed in. Describe your own level, or press the button.',
    request: 'A looping level theme for a pixel-art platformer, chiptune',
  },
};
