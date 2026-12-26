// Brings the chat commands on /learn (landing/learn/LearnIndex.tsx) up to date with the server's list (GET /api/commands): each group,
// then each command with what it does, an example, and whether it uses a reply. No React on public pages.
import type { SlashCommand } from '@shawarma/shared';
import { langHeaders, t } from '../i18n';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** The list as HTML: an h3 per group, a dl of its commands (every word from the server escaped). */
export function commandsHtml(list: SlashCommand[]): string {
  const groups = new Map<string, SlashCommand[]>();
  for (const c of list) groups.set(c.group, [...(groups.get(c.group) ?? []), c]);
  return [...groups].map(([group, commands]) => `<h3>${esc(group)}</h3><dl class="ld-command-list">${commands.map((c) =>
    `<dt><code>/${esc(c.name)}</code>${c.locked ? `<span class="ld-command-tag">${esc(c.locked)}</span>` : ''}</dt>`
    + `<dd><span class="ld-command-hint">${esc(c.hint)}.</span><span class="ld-command-example">${esc(t('learn.commands.example', { example: '\u0000' })).replace('\u0000', `<bdi dir="ltr">${esc(c.example)}</bdi>`)}</span>`
    + `<span class="ld-command-cost">${esc(c.runs === 'app' ? t('learn.commands.instant') : t('learn.commands.reply'))}</span></dd>`).join('')}</dl>`).join('');
}

export async function installCommands(doc: Document, fetchList: () => Promise<Response> = () => fetch('/api/commands', { headers: langHeaders() })): Promise<void> {
  const box = doc.querySelector<HTMLElement>('[data-commands]');
  if (!box) return;
  try {
    const res = await fetchList();
    if (!res.ok) throw new Error(String(res.status));
    box.innerHTML = commandsHtml((await res.json()) as SlashCommand[]);
  } catch {
    // no answer: the list the page came with stays
    if (!box.querySelector('dl')) box.textContent = t('learn.commands.failed');
  }
}
