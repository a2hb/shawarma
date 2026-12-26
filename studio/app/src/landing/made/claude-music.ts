import { AGENT_SONGS } from './songs/agent';
import { CLIENTS, KEY_PLACEHOLDER, MCP_URL } from '../../developer/setup';
import { CREDITS, OWN_IT, type MadeFor } from './types';

// GEO answer page: "can Claude make music?", "Claude make a song". The MCP way: Claude calls Shawarma's tools. The
// `clay` world: a warm chat on paper, the tool calls as quiet lines between the messages.
const claudeClients = CLIENTS.filter((c) => c.id === 'claude-ai' || c.id === 'claude-code');

export const CLAUDE_MUSIC: MadeFor = {
  id: 'claude-music',
  path: '/guides/claude-music',
  name: 'Make music with Claude',
  blurb: 'Claude makes and changes tracks through Shawarma.',
  title: 'Can Claude make music? Make a track with Claude',
  description:
    'Claude cannot play sound by itself. Add the Shawarma MCP server and Claude can make a track, change only the part you ask for, and give you an MP3.',
  h1: 'Can Claude make music? Yes, with Shawarma',
  h1Tail: 'with Shawarma',
  theme: 'clay',
  intro: [
    'Claude cannot make sound by itself. Add Shawarma to Claude, and Claude can make a track, change it and give you the MP3.',
    `Shawarma is a music MCP server at ${MCP_URL}. You ask Claude for a track in plain words. Claude calls make_song, then change_song for each change, and only that part of the track changes.`,
  ],
  songsHeading: 'The same track, after one more ask',
  songs: [
    {
      own: {
        id: 'made-claude-first',
        emoji: '💬',
        name: 'First ask',
        sound: '86 BPM, warm keys and a soft beat, made by asking Claude',
        clipFrom: 2,
        code: `setcpm(21.5) // 86 BPM, D major, "a calm song for my morning video"

const keys = note("<[d3,f#3,a3,c#4] [b2,d3,f#3,a3] [g2,b2,d3,f#3] [a2,c#3,e3,g3]>").s("gm_epiano1").gain(.3).room(.4)
const bass = note("<d2 b1 g1 a1>").s("gm_acoustic_bass").gain(.4)
const drums = s("bd ~ ~ ~ ~ ~ bd ~, ~ ~ rim ~, [~ hh]*4").gain(.24)
const bells = note("<[f#5 ~ a5 ~] [~ d5 ~ f#5] [b4 ~ d5 ~] [~ c#5 e5 ~]>").s("glockenspiel").gain(.14).delay(.3)

arrange(
  [2, stack(keys, bass)],                 // the morning
  [8, stack(keys, bass, drums, bells)],   // the day starts
)
`,
      },
    },
    {
      own: {
        id: 'made-claude-change',
        emoji: '🥁',
        name: 'Busier drums',
        sound: 'the same track: only the drums changed',
        ask: 'make the drums busier, keep the rest',
        clipFrom: 2,
        code: `setcpm(21.5) // 86 BPM, D major, after "make the drums busier, keep the rest"

const keys = note("<[d3,f#3,a3,c#4] [b2,d3,f#3,a3] [g2,b2,d3,f#3] [a2,c#3,e3,g3]>").s("gm_epiano1").gain(.3).room(.4)
const bass = note("<d2 b1 g1 a1>").s("gm_acoustic_bass").gain(.4)
// only this line changed: a second kick, claps on two and four, sixteenth hats
const drums = s("bd ~ ~ bd ~ ~ bd ~, ~ cp ~ cp, hh*16").gain(.28)
const bells = note("<[f#5 ~ a5 ~] [~ d5 ~ f#5] [b4 ~ d5 ~] [~ c#5 e5 ~]>").s("glockenspiel").gain(.14).delay(.3)

arrange(
  [2, stack(keys, bass)],                 // the morning
  [8, stack(keys, bass, drums, bells)],   // the day starts
)
`,
      },
    },
  ],
  sections: [
    {
      id: 'mf-claude-setup',
      heading: 'Works in Claude: add Shawarma in a minute',
      text: `Add it to Claude as a custom connector, with the address ${MCP_URL}. Then ask Claude for a track.`,
      cards: claudeClients.map((c) => ({ title: c.name, text: c.where, lines: c.snippet?.(KEY_PLACEHOLDER), steps: c.steps })),
      link: { href: '/developers', text: 'All the setup lines and tools for agents' },
    },
  ],
  kept: AGENT_SONGS,
  points: {
    heading: 'What Claude does',
    steps: true,
    items: [
      { icon: '1', title: 'You ask Claude', text: '"Make a calm track for my morning video." Plain words, like any other ask.' },
      { icon: '2', title: 'Claude calls make_song', text: 'Shawarma writes the track and sends back a link that plays, and a track Claude can change.' },
      { icon: '3', title: 'You ask for changes', text: '"Busier drums." Claude calls change_song, and only the drums change. Ask for the MP3, and Claude calls export_audio.' },
    ],
  },
  asks: ['make the drums busier, keep the rest', 'make it 30 seconds with an ending', 'go back to the first version', 'give me the MP3', 'share a link I can send'],
  faq: [
    { q: 'Can Claude make music?', a: 'Not by itself: Claude writes words and code, not sound. With the Shawarma MCP server added, Claude can make tracks you can play, change and download.' },
    { q: 'How do I ask Claude to make a track?', a: 'Add Shawarma to Claude once (Claude.ai: Settings, Connectors; Claude Code: one line). Then ask "make a track for my video" and Claude does the rest.' },
    { q: 'Can Claude change a track it made?', a: 'Yes. Every track keeps its versions. Ask for busier drums or a longer ending and only that part changes. Ask to go back and the earlier version returns.' },
    { q: 'Do I need to pay?', a: 'No. On Free, Claude can write the music code itself and Shawarma checks, saves and plays it. You download 3 MP3s a month. With Pro, Shawarma writes the track itself and you download every track as MP3 or WAV.' },
    { q: 'Does the track have singing?', a: 'No. Shawarma makes instrumental music only.' },
    { q: 'Who owns the tracks?', a: `${OWN_IT} ${CREDITS}` },
  ],
  box: {
    heading: 'Or make a track right here',
    text: 'No Claude needed: a calm track is already typed in. Press the button, or say what you need.',
    request: 'A calm track for my morning video, warm keys and a soft beat',
  },
};
