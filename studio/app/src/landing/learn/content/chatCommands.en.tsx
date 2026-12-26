// The chat commands on /learn in English (LearnIndex.tsx draws them; an Arabic chatCommands.ar.tsx sits next to it). The list
// itself is the server's, in the page's language (seo/commandsList.ts).
import type { GuideText } from './types';

export const CHAT_COMMANDS_EN: Omit<GuideText, 'Body'> = {
  title: 'Chat commands',
  lede: () => <>Type <strong>/</strong> in the chat to pick a command: a quicker way to ask for the things people ask for most. Commands that change the track still show you each change to keep or undo; the app ones (download, save, play, tempo) happen at once and don’t count as changes.</>,
};
