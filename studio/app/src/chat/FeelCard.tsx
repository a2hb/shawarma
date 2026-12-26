import type { Feel } from '@shawarma/shared';
import { t, type MessageKey } from '../i18n';
import { feelLines } from './feel';

/** The card's fixed words, by key: the copy test reads them (no name, no claim of likeness). */
export const FEEL_WORD_KEYS: readonly MessageKey[] = ['chat.feel.lead', 'chat.feel.title', 'chat.feel.from', 'chat.feel.tempo', 'chat.feel.groove', 'chat.feel.key', 'chat.feel.sounds',
  'chat.feel.mood', 'chat.feel.note', 'chat.feel.play', 'chat.feel.undo', 'chat.feel.change', 'chat.feel.changeText'];

/**
 * "The feel": the request named an artist, a band, a known track, a film or a game, and this is what the reply aims
 * for instead of a copy: tempo, groove, key, sounds and mood in plain words (the server took any name out:
 * ai/feel.ts), and the line that it is a new melody and that nothing was uploaded. The card never shows a name; the
 * person's own message above it may.
 */
export function FeelCard(props: {
  feel: Feel;
  actions: { onPlay(): void; onUndo?: () => void; onChange(): void; busy?: boolean } | null;
}) {
  const a = props.actions;
  return (
    <div className="msg-feel">
      <p className="feel-lead">{t('chat.feel.lead')}</p>
      <section className="feel-card" aria-labelledby="feel-title" data-feel>
        <header className="feel-head"><h3 id="feel-title">{t('chat.feel.title')}</h3><span>{t('chat.feel.from')}</span></header>
        <dl className="feel-lines">
          {feelLines(props.feel).map((k) => <div key={k}><dt>{t(`chat.feel.${k}` as MessageKey)}</dt><dd data-feel-line={k}>{props.feel[k]}</dd></div>)}
        </dl>
        <p className="feel-note">{t('chat.feel.note')}</p>
        {a && (
          <div className="feel-actions">
            <button type="button" className="btn btn-primary" onClick={a.onPlay}>{t('chat.feel.play')}</button>
            <button type="button" className="btn btn-outline" disabled={!a.onUndo || a.busy} onClick={a.onUndo}>{t('chat.feel.undo')}</button>
            <button type="button" className="btn btn-outline" onClick={a.onChange}>{t('chat.feel.change')}</button>
          </div>
        )}
      </section>
    </div>
  );
}
