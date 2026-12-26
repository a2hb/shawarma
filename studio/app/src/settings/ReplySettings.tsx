import { useState } from 'react';
import { getReplyStyle, setReplyStyle, type ReplyStyle } from './replyStyle';
import { t } from '../i18n';

const choices = (): { id: ReplyStyle; label: string; hint: string }[] => [
  { id: 'explain', label: t('studio.settings.explain'), hint: t('studio.settings.explainHint') },
  { id: 'short', label: t('studio.settings.short'), hint: t('studio.settings.shortHint') },
];

/** Replies: Explain (the default) or Short (Simplified Technical English, few words). Applies from the next message. */
export function ReplySettings() {
  const [style, setStyle] = useState<ReplyStyle>(getReplyStyle);
  const pick = (s: ReplyStyle) => { setReplyStyle(s); setStyle(s); };
  return (
    <section className="modal-section">
      <h3>{t('studio.settings.replies')}</h3>
      <div className="segmented" role="group" aria-label={t('studio.settings.replies')}>
        {choices().map((c) => <button key={c.id} type="button" aria-pressed={style === c.id} onClick={() => pick(c.id)}>{c.label}</button>)}
      </div>
      <p className="muted">{choices().find((c) => c.id === style)!.hint}</p>
    </section>
  );
}
