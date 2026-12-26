import type { MadeFor } from './types';

// The length changer: makes the visitor's own track longer or shorter in the browser (landing/filetools). People
// search "make music longer", "extend music for a video", "cut a track to 30 seconds".
export const MUSIC_LENGTH: MadeFor = {
  id: 'music-length',
  path: '/tools/music-length',
  name: 'Music length changer',
  blurb: 'Make a track longer or shorter, to the second.',
  title: 'Make music longer or shorter to fit: free, no upload',
  description:
    'Drop a track and type the length you need, from 3 seconds to an hour. It repeats or skips where the music sounds the same. Free, no upload.',
  h1: 'Make your music fit the time',
  h1Tail: 'fit the time',
  theme: 'editor',
  intro: [
    'Your video is 1:30 and the music is 2:10. Or your game night needs an hour and the track is three minutes.',
    'Drop the track and type the length. The page finds places that sound the same, and jumps between them. The speed and the pitch stay.',
  ],
  fileTool: 'length',
  songsHeading: 'Tracks made here, at any length',
  songs: [
    { template: 'ambient', emoji: '🌌', name: 'Slow pads', sound: 'calm background, easy to make longer' },
    { template: 'breakbeat', emoji: '⚡', name: 'Breakbeat', sound: 'fast drums for a short video' },
  ],
  sections: [{
    id: 'mf-two-endings',
    heading: 'Two ways to end',
    cards: [
      { title: 'Its own ending', text: 'The track ends the way it was written. The length comes as close as the music allows, and the page shows it first.' },
      { title: 'Fade out', text: 'The length is exact. The last seconds fade to silence, which suits a video cut or a background sound.' },
    ],
  }],
  points: {
    heading: 'How it works',
    steps: true,
    items: [
      { icon: '📂', title: 'Drop your track', text: 'WAV, MP3, OGG or FLAC, up to 10 minutes. It is read on your device and never uploaded.' },
      { icon: '⏱️', title: 'Type the length', text: 'From 3 seconds to an hour. Pick its own ending or a fade.' },
      { icon: '👂', title: 'Hear a join, then download', text: 'Listen to the place where it jumps before you take the WAV.' },
    ],
  },
  asks: ['make it 45 seconds long', 'a longer intro', 'end on a big hit', 'quieter under the talking', 'a short version for a vertical video'],
  faq: [
    { q: 'Does it slow the music down?', a: 'No. The speed and the pitch stay the same. It plays a stretch again, or leaves one out.' },
    { q: 'Which music works best?', a: 'Music with a steady beat or a repeating part. A track that never repeats has fewer good places, and the page tells you so.' },
    { q: 'Is my file uploaded?', a: 'No. Your browser does the work on your device. The sound and the name of the file are never sent.' },
    { q: 'Can I use any track?', a: 'Use music you made or have permission to use. This page does not change who owns it.' },
    { q: 'How big is an hour of music?', a: 'About 640 MB as a stereo WAV. The page shows the size before you download.' },
  ],
  box: {
    heading: 'Or make music at the right length',
    text: 'Say the length and the mood. An AI writes the notes, and you change any part by asking.',
    request: 'A bright 30-second background track for a cooking video, light drums and a plucked melody',
  },
};
