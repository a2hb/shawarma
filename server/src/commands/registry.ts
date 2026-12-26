// Slash commands: typed at the start of a chat message ("/review drop"). The editor knows nothing about
// them: it asks GET /api/commands for the list (name, group, one-line help, example, whether it runs in the
// chat or in the app) and shows it when the message starts with "/". Everything a command does is here:
// - chat commands turn the typed words into the request the model gets (and its mode: think deeper, no edits);
// - app commands turn them into one of the editor's generic actions (export, save, play, tempo), with no AI.
// The docs page lists the same commands (the help and examples below are its text). The help and group names the
// list shows are in the server catalogue (i18n/en.ts command.*), in the language of the request; `hint` and `group`
// below are their English words (the catalogue keeps the same words).
import { boardRequest } from '../ai/prompt';
import type { AppAction, Lang, SlashCommand } from '@shawarma/shared';
import { t, type Key } from '../i18n';

/** What a chat command sends to the model instead of the typed text. */
export interface ChatExpansion {
  request: string;
  /** Think deeper for this message (plan-gated like the toggle). */
  deep?: boolean;
  /** This message must not change the song (propose_edit is refused). */
  noEdits?: boolean;
}

/** What the command needs from the song to be understood. */
export interface CommandContext { hasSelection: boolean }

interface Def {
  name: string;
  group: string;
  hint: string;
  example: string;
  /** Words after the command are required (the editor fills the name in and waits for them). */
  needsArgs?: boolean;
  pro?: boolean;
  chat?: (args: string, ctx: CommandContext) => ChatExpansion;
  app?: (args: string) => AppAction | { error: string };
}


const DEFS: Def[] = [
  {
    name: 'review', group: 'Listen and fix', hint: 'Listen to the track and say what to fix', example: '/review drop',
    chat: (a) => ({
      noEdits: true,
      request: `Listen to ${a ? `the section "${a}" (use its time window; if no section has that name, the whole track)` : 'the whole track'} with request_audio_analysis. Then always write 1-2 sentences: what matters most, ending with the fix you would make as a question ("Want me to …?"). You may also offer up to three fixes as buttons with offer_ideas.`,
    }),
  },
  {
    name: 'fix', group: 'Listen and fix', hint: 'Fix what the review found, then listen again', example: '/fix 2',
    chat: (a) => {
      const which = /^\d+$/.test(a) ? `finding ${a} from your last listen` : a ? `this: ${a}` : 'the findings marked [fix] from your last listen';
      return { request: `Fix ${which}. If you have not listened in this conversation yet, listen first with request_audio_analysis. Make the change with propose_edit, then listen once more over the same window and say in one sentence what changed. If it is still off, say so and stop.` };
    },
  },
  {
    name: 'vary', group: 'Write', hint: 'A new take on one part; the rest stays', example: '/vary drums',
    chat: (a) => ({ request: `Make a variation of ${a || 'the drums'}: same role and feel, a new pattern. Change only that part; leave every other layer as it is.` }),
  },
  {
    name: 'arrange', group: 'Write', hint: 'Turn a loop into a track with sections', example: '/arrange 2 min, big drop',
    chat: (a) => ({ request: `Turn this into a full track with arrange(): an intro, a build, the main part, a break, the main part again and an outro, each a whole number of cycles. Reuse the existing layers and add or drop layers per section so each one sounds different.${a ? ` The user adds: ${a}` : ''}` }),
  },
  {
    name: 'board', group: 'Write', hint: 'A set of looping scenes for game night', example: '/board tavern, travel, fight, boss, rest',
    chat: (a) => ({ request: boardRequest(a) }),
  },
  {
    name: 'extend', group: 'Write', hint: 'Make it longer, continuing what it does', example: '/extend 16 bars',
    chat: (a) => ({ request: `Make the track longer by ${a || '8 bars'}, continuing what it does: a new section or more cycles of the last one, with a small change so it does not just repeat.` }),
  },
  {
    name: 'style', group: 'Write', hint: 'Same track in a new genre', example: '/style lo-fi', needsArgs: true,
    chat: (a) => ({ request: `Rework the track in the style of ${a}: the tempo, drum pattern, sounds and effects typical of it. Keep the melody and chords recognisable.` }),
  },
  {
    name: 'sound', group: 'Write', hint: 'Find a sound and add it', example: '/sound warm pad', needsArgs: true,
    chat: (a) => ({ request: `Find a sound for: ${a}. Use only sounds check_code accepts (search_examples when unsure). Add it as a new layer that fits the track, at a modest level, and say which sound you picked.` }),
  },
  {
    name: 'tidy', group: 'Write', hint: 'Cleaner code, the same sound', example: '/tidy',
    chat: () => ({ request: 'Tidy the code without changing how it sounds: a named const per layer, consistent formatting, a short comment per section. Before your first edit, call query_events for the first 4 cycles; after your last edit, query the same window and check the events are identical. Undo any difference.' }),
  },
  {
    name: 'explain', group: 'Understand', hint: 'What this code does, in plain words', example: '/explain',
    chat: (a, ctx) => ({ noEdits: true, request: `Explain ${a ? a : ctx.hasSelection ? 'the selected code' : 'this track'} in plain words for someone learning music code: what each part does and how it sounds. At most six short sentences, plain text.` }),
  },
  {
    name: 'ideas', group: 'Understand', hint: 'Three next moves to pick from', example: '/ideas',
    chat: (a) => ({ noEdits: true, request: `Suggest three different next moves for this track${a ? ` (${a})` : ''}: give them with the offer_ideas tool, each a short instruction the user could send (under 60 characters). Then say one sentence.` }),
  },
  {
    name: 'deep', group: 'Mode', hint: 'Careful mode for this message', example: '/deep rewrite the bridge', needsArgs: true, pro: true,
    chat: (a) => ({ deep: true, request: a }),
  },
  {
    name: 'export', group: 'App', hint: 'Download WAV + MP3, or one section', example: '/export drop',
    app: (a) => {
      const words = a.split(/\s+/).filter(Boolean);
      const small = words.some((w) => /^(small|mp3)$/i.test(w));
      const section = words.filter((w) => !/^(small|mp3|wav)$/i.test(w)).join(' ');
      return { type: 'export', ...(section ? { section } : {}), ...(small ? { small: true } : {}) };
    },
  },
  {
    name: 'save', group: 'App', hint: 'Save a version with a note', example: '/save before the drop rework',
    app: (a) => ({ type: 'save', ...(a ? { message: a.slice(0, 200) } : {}) }),
  },
  {
    name: 'play', group: 'App', hint: 'Play from a section', example: '/play drop',
    app: (a) => ({ type: 'play', ...(a ? { section: a } : {}) }),
  },
  {
    name: 'tempo', group: 'App', hint: 'Set the tempo in BPM', example: '/tempo 124', needsArgs: true,
    app: (a) => {
      const bpm = Number(a.replace(/bpm$/i, '').trim());
      if (!Number.isFinite(bpm) || bpm < 20 || bpm > 400) return { error: 'Give the tempo in BPM, e.g. /tempo 124.' };
      return { type: 'tempo', bpm: Math.round(bpm * 100) / 100 };
    },
  },
];

const BY_NAME = new Map(DEFS.map((d) => [d.name, d]));

/**
 * Arabic-Indic (٠-٩) and Extended Arabic-Indic (۰-۹) digits as 0-9, and the Arabic decimal sign (٫) as a point:
 * the Arabic iPhone keyboard types them ("/tempo ١٢٤").
 */
export const westernDigits = (s: string) =>
  s.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) & 0xf)).replace(/(?<=\d)\u066b(?=\d)/g, '.');

/** "/review drop" → the command and the words after it; null when the message is not a known command. */
export function parseCommand(text: string): { def: Def; args: string } | null {
  const m = /^\/([a-z]+)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  const def = m ? BY_NAME.get(m[1].toLowerCase()) : undefined;
  return def ? { def, args: westernDigits(m![2] ?? '').trim() } : null;
}

const GROUP_KEYS: Record<string, Key> = {
  'Listen and fix': 'command.group.listen', Write: 'command.group.write', Understand: 'command.group.understand', Mode: 'command.group.mode', App: 'command.group.app',
};

/** The list the editor shows, in `lang` (default English); `deepAllowed` false marks the plan-gated ones. */
export function commandList(opts: { deepAllowed: boolean; lang?: Lang }): SlashCommand[] {
  const lang = opts.lang ?? 'en';
  return DEFS.map((d) => ({
    name: d.name, group: t(lang, GROUP_KEYS[d.group]), hint: t(lang, `command.${d.name}` as Key), example: d.example, runs: d.app ? 'app' as const : 'chat' as const,
    ...(d.needsArgs ? { needsArgs: true } : {}),
    ...(d.pro && !opts.deepAllowed ? { locked: 'Pro' } : {}),
  }));
}

/** A chat message that starts with a chat command, expanded; null for anything else (sent as typed). */
export function expandChat(text: string, ctx: CommandContext): ({ name: string } & ChatExpansion) | { error: string } | null {
  const p = parseCommand(text);
  if (!p?.def.chat) return null;
  if (p.def.needsArgs && !p.args) return { error: `Add what you want after /${p.def.name}, e.g. ${p.def.example}.` };
  return { name: p.def.name, ...p.def.chat(p.args, ctx) };
}

/** An app command, as the action the editor runs; an error when it is not one or its words don't fit. */
export function appAction(text: string): AppAction | { error: string } {
  const p = parseCommand(text);
  if (!p?.def.app) return { error: 'That is not an app command.' };
  return p.def.app(p.args);
}
