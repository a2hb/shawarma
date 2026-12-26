// A block of Strudel code on the public pages. Prerendered: the quoted patterns are set in ink and comments
// in a fainter grey, so the part you change most (the text in quotes) stands out. Under it, Listen (a
// recording, see audio.ts; listen.ts plays it) and Open in Shawarma (projects/openLink.ts).
import type { ReactNode } from 'react';
import { t } from '../../i18n';
import { openSnippetHref } from '../../projects/openLink';
import { useSite } from '../site';
import { clipNotesSrc, clipSrc } from './audio';
import { ChangeExample } from './ChangeExample';
import { ExamplePlayer } from './ExamplePlayer';
import { EditBlock } from './LiveButtons';
import { SNIPPETS, type SnippetId } from './snippets';

/** Split code into plain text, quoted strings and // comments (enough for the snippets on these pages). */
export function codeTokens(code: string): { kind: 'text' | 'string' | 'comment'; text: string }[] {
  const out: { kind: 'text' | 'string' | 'comment'; text: string }[] = [];
  const re = /("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\/\/[^\n]*)/g;
  let last = 0;
  for (const m of code.matchAll(re)) {
    if (m.index > last) out.push({ kind: 'text', text: code.slice(last, m.index) });
    out.push({ kind: m[1] ? 'string' : 'comment', text: m[0] });
    last = m.index + m[0].length;
  }
  if (last < code.length) out.push({ kind: 'text', text: code.slice(last) });
  return out;
}

/** Plain code with a break point (<wbr>) before each chained `.name(`, where a wrapped line on a phone should break. */
function Breakable({ text }: { text: string }) {
  const parts = text.split(/(?=\.[A-Za-z_$][\w$]*\()/);
  return <>{parts.map((p, i) => <span key={i}>{i > 0 && <wbr />}{p}</span>)}</>;
}

export function CodeText({ code }: { code: string }) {
  return <>{codeTokens(code).map((t, i) => (t.kind === 'text' ? <Breakable key={i} text={t.text} /> : <span key={i} className={t.kind === 'string' ? 'ld-c-str' : 'ld-c-com'}>{t.text}</span>))}</>;
}

export const PlayIcon = () => <svg className="ld-listen-icon ic ic-3" viewBox="0 0 12 12" aria-hidden="true"><path className="ld-listen-play" d="M3 1.8v8.4L10.2 6z" /><rect className="ld-listen-stop" x="2.5" y="2.5" width="7" height="7" rx="1" /></svg>;

/**
 * Plays a recording of the clip `clip` (audio.ts) with listen.ts. With `name` it is an icon-only button
 * named "Listen: <name>" (the cheat sheet's rows); without, it says Listen.
 */
export function Listen({ clip, name }: { clip: string; name?: string }) {
  const src = clipSrc(clip);
  if (!src) return null;
  return name
    ? <button type="button" className="ld-listen ld-listen-icon-only" data-listen={src} data-name={name} aria-label={t('learn.listenTo', { name })}><PlayIcon /></button>
    : <button type="button" className="ld-listen" data-listen={src} data-notes={clipNotesSrc(clip) ?? undefined}><PlayIcon /><span className="ld-listen-text">{t('learn.listen')}</span></button>;
}

/**
 * A code block, by snippet id or with literal code, and an optional line under it about what you hear.
 * `listen`: the clip to play (default: the snippet id); `open`: where Open in Shawarma goes (default: the
 * snippet; false for none). Neither is shown while the editor is not open yet (coming-soon builds).
 * `player`: the track's name: a player with its waveform over the code in place of Listen (/learn/examples).
 * `change`: the example its box "Change this beat by asking" is for (default: the clip; ChangeExample.tsx has the list).
 */
export function Code({ id, code, children, label, listen, open, player, change }: {
  id?: SnippetId; code?: string; children?: ReactNode; label?: string; listen?: string; open?: string | false; player?: string; change?: string;
}) {
  const { comingSoon } = useSite();
  // each line in its own span, with its line end: the text is the code as written, and a phone can indent what wraps
  // (the spaces that line up the comments, all but one, are in a span of their own: a phone leaves them out)
  const line = (text: string) => text.split(/(?<=\n)/).map((l, i) => {
    const [, before, gap, comment] = /^([^"'`]*?\S )( +)(\/\/[\s\S]*)$/.exec(l) ?? [null, l, '', ''];
    return <span key={i} className="ld-c-line"><CodeText code={before} />{gap && <span className="ld-c-gap">{gap}</span>}{comment && <CodeText code={comment} />}</span>;
  });
  const text = code ?? (id ? SNIPPETS[id] : '');
  const clip = listen ?? id;
  const openHref = comingSoon ? null : open === undefined ? (id ? openSnippetHref(id) : null) : open || null;
  const example = change ?? clip;
  const hasClip = clip !== undefined && clipSrc(clip) !== null;
  return (
    <figure className="ld-codefig">
      {hasClip && player && <ExamplePlayer clip={clip!} name={player} />}
      <pre className="ld-code" tabIndex={0} aria-label={label ?? t('learn.musicCode')}><code>{line(text)}</code></pre>
      {hasClip && !player && <div className="ld-code-progress" data-code-progress hidden aria-hidden="true"><span /></div>}
      {((hasClip && !player) || openHref) && (
        <div className="ld-code-actions">
          {hasClip && !player && <Listen clip={clip!} />}
          <EditBlock />
          {openHref && <a className="ld-open" href={openHref}>{t('learn.openIn')}</a>}
        </div>
      )}
      {children && <figcaption>{children}</figcaption>}
      {example && <ChangeExample example={example} open={Boolean(player)} openHref={openHref} />}
    </figure>
  );
}

/** Inline code. */
export const C = ({ children }: { children: ReactNode }) => <code className="ld-ic">{children}</code>;
