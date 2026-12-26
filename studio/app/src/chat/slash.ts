// The "/" menu in the message box. Which commands exist, what they say and what they do is the server's
// (GET /api/commands); this only matches what is typed against that list.
import type { SlashCommand } from '@shawarma/shared';

/** The command a message starts with ("/review drop" → review), if the server lists it. */
export function findCommand(text: string, commands: SlashCommand[]): SlashCommand | null {
  const m = /^\/([a-z]+)(?:\s|$)/i.exec(text.trimStart());
  return m ? commands.find((c) => c.name === m[1].toLowerCase()) ?? null : null;
}

/**
 * While the name is being typed ("/re"): the commands it could be, those whose name starts with it first,
 * then those whose help mentions it. Null once a space follows the name, or when the message is no command.
 */
export function slashMatches(text: string, commands: SlashCommand[]): SlashCommand[] | null {
  const m = /^\/([a-z]*)$/i.exec(text);
  if (!m) return null;
  const q = m[1].toLowerCase();
  const starts = commands.filter((c) => c.name.startsWith(q));
  const mentions = q.length >= 2 ? commands.filter((c) => !c.name.startsWith(q) && c.hint.toLowerCase().includes(q)) : [];
  return [...starts, ...mentions];
}

/** The commands in their groups, in the server's order. */
export function grouped(commands: SlashCommand[]): { group: string; commands: SlashCommand[] }[] {
  const out: { group: string; commands: SlashCommand[] }[] = [];
  for (const c of commands) {
    const g = out.find((x) => x.group === c.group);
    if (g) g.commands.push(c); else out.push({ group: c.group, commands: [c] });
  }
  return out;
}

/** The matches in the order the menu shows them (by group), which the arrow keys move through. */
export const inMenuOrder = (commands: SlashCommand[]) => grouped(commands).flatMap((g) => g.commands);

/**
 * The section an app command names ("drop", "the drop", "section 2", "2"): its label exactly, then a label
 * that starts with the words, then by number. Null when none fits.
 */
export function findSection<S extends { label: string }>(sections: S[], words: string): S | null {
  const w = words.trim().toLowerCase().replace(/^the\s+/, '');
  if (!w) return null;
  const n = /^(?:section\s*)?(\d+)$/.exec(w);
  if (n) return sections.at(Number(n[1]) - 1) ?? null;
  return sections.find((s) => s.label.trim().toLowerCase() === w) ?? sections.find((s) => s.label.trim().toLowerCase().startsWith(w)) ?? null;
}
