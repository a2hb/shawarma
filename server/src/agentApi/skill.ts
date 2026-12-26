// The skill file for coding agents (Claude Code, Codex, Cursor: the shared SKILL.md format) at /skill.md, for anyone. The setup
// lines on /developers save it in the agent's skills folder. It puts the free path first: the agent writes the track
// itself with the guide, tries it with check_code (no sign-in, openDoor.ts), and the person signs in only to save it.
// The guide is the same text the `guide` tool gives, so a skill saved today and the server cannot say different things.
// Never names the music engine (skill.test.ts).
import { GUIDE } from './guide';

export const SKILL_NAME = 'shawarma-music';
export const SKILL_PATH = '/skill.md';
const DESCRIPTION = 'Make instrumental music and loops with Shawarma by writing music code: a beat, background music for a game, a video or an app, an intro, an Arabic rhythm or maqam melody. Use when the person asks for a track, a beat, a loop or background music, or for a change to one made here. Not for vocals with lyrics, speech, or editing recorded audio.';

export function skillFile(publicUrl: string): string {
  const base = publicUrl.replace(/\/+$/, '');
  return [
    `---\nname: ${SKILL_NAME}\ndescription: ${DESCRIPTION}\n---`,
    '# Music with Shawarma',
    'You write the track as short music code. Shawarma checks it, saves it and gives a link that plays in any browser. Tracks are instrumental (sung vowels, no lyrics).',
    '## Do this first (free: you write the track)',
    [
      `1. Use the tools of the \`shawarma\` MCP server at ${base}/mcp. If they are missing, give the person the setup line for their app from ${base}/developers and stop there.`,
      '2. Write the whole track with the guide below. Ask at most one question, and only if the use or the length is unclear.',
      '3. Run `check_code`. Correct what it reports and run it again until it passes. `guide`, `list_sounds` and `check_code` need no account.',
      '4. Run `write_song` with a short title to save it. This needs the person to sign in to Shawarma once (a free account is enough); the app asks them. Never ask for a password.',
      '5. Run `share_song` when they want a link to play or send, and give them that link.',
    ].join('\n'),
    'To change a saved track: `get_song` for its present code, change only the part they asked about, `check_code`, then `write_song` with the same `song_id`. Every save is a new version, and `restore_version` goes back.',
    '## Only when the person asks for it',
    '`make_song` and `change_song` let Shawarma\'s own AI write instead of you. They use the person\'s monthly chat use, so do not choose them by yourself. `export_audio` gives an MP3 or WAV file if the person\'s plan has it; when it does not, say what the tool answered and offer the link.',
    '## Say it as it is',
    `An AI writes the notes; tell anyone who asks. What a track may be used for depends on the person's plan: ${base}/terms. Do not copy a known track or an artist by name: describe the tempo, the instruments and the mood.`,
    GUIDE.replace(/^# .*\n+/, '# The music code\n\n').replace(/\n## Two ways to make a track\n[\s\S]*?(?=\n## )/, ''),
    '',
  ].join('\n\n').replace(/\n+$/, '\n');
}
