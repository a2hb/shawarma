// The one review bar: a finished change is kept by itself, and this bar says so and lets you compare it by ear
// (Before / After), take it back (Undo) or ask for a different one (Try another). The same bar on a phone (docked on
// the message box), under the track in the laptop's Player view and over the code in its Code view. There is no
// Keep: it replaced the three earlier review designs.
import { useState, type ReactNode } from 'react';
import type { LandedChange } from '../chat/ChatPanel';
import { t } from '../i18n';
import { appErrorText } from '../songs/pageError';

export function ChangeStrip(props: {
  change: LandedChange;
  /** A phone: the bar docked on the message box, its text a button that plays the new version. */
  phone?: boolean;
  /** A phone: the button the first tap for sound lands on (the runtime lies over it, client.ts primeOver). */
  listenButton?(el: HTMLButtonElement | null): void;
  /** Sound locked, and it says so: no play now. */
  locked?(): boolean;
  /**
   * A phone, thumb first: the bar takes the play bar's place and keeps Play where it was, at the start of its first
   * row, with More at the end. `playButton`: the round Play while stopped (the first tap for sound can land there too;
   * the bar's words come first, client.ts PRIME_ORDER).
   */
  head?: { playing: boolean; onPlay(): void; onPause(): void; playButton?(el: HTMLButtonElement | null): void; more: ReactNode };
}) {
  const c = props.change;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(appErrorText(e)); } finally { setBusy(false); }
  };
  const disabled = busy || c.busy;
  const before = c.previewing === 'original';
  const playingNew = c.previewing === 'proposal';
  const play = (which: 'before' | 'after') => {
    if (which === 'before' ? before : playingNew) { c.stop(); return; }
    if (props.locked?.()) return;
    if (which === 'before') c.before(); else c.after();
  };
  // the track plays with the change kept in it (the Pause beside the words): it says so, never "Tap to hear it"
  const heard = playingNew || Boolean(props.head?.playing);
  const status = <><span className="review-kept">{t('studio.change.kept')}</span> {before ? t('studio.change.beforePlaying') : heard ? t('studio.change.playingNew') : t(props.phone ? 'studio.change.tapToHear' : 'studio.change.keptSilent')}</>;
  const summary = c.summary.charAt(0).toLocaleUpperCase() + c.summary.slice(1);
  const compare = (
    <div className="segmented" role="group" aria-label={t('studio.change.compare')}>
      <button type="button" aria-pressed={before} onClick={() => play('before')}>{t('studio.change.before')}</button>
      <button type="button" aria-pressed={!before} onClick={() => play('after')}>{t('studio.change.after')}</button>
    </div>
  );
  const problem = (error || c.error) && <span role="alert" className="err-text">{error || c.error}</span>;
  const actions = <>
    <button type="button" className="btn btn-outline" disabled={disabled} onClick={() => void run(c.undo)}>{t('studio.change.undo')}</button>
    {!c.noTryAnother && <button type="button" className="btn btn-outline" disabled={disabled || !c.canTryAnother} title={t('studio.change.tryAnotherTitle')} onClick={() => void run(c.tryAnother)}>{t('studio.change.tryAnother')}</button>}
  </>;
  if (props.phone) {
    const h = props.head;
    const words = (
      <button type="button" ref={props.listenButton} className="player-change-text" aria-pressed={playingNew} onClick={() => play('after')}>
        <strong>{summary}</strong>
        <span>{status}</span>
      </button>
    );
    return (
      <section className="player-change player-change-phone review-bar" aria-label={t('studio.change.label')}>
        {h ? (
          <div className="review-head">
            <button type="button" ref={h.playing ? undefined : h.playButton} className={`player-play${h.playing ? ' on' : ''}`} aria-label={t(h.playing ? 'studio.phone.pause' : 'studio.player.play')}
              onClick={h.playing ? h.onPause : h.onPlay}>
              {h.playing
                ? <svg className="ic ic-5" viewBox="0 0 20 20" aria-hidden="true"><rect x="5.5" y="4.5" width="3" height="11" rx="1" fill="currentColor" /><rect x="11.5" y="4.5" width="3" height="11" rx="1" fill="currentColor" /></svg>
                : <svg className="ic ic-5" viewBox="0 0 20 20" aria-hidden="true"><path d="M6.5 4.2v11.6L16 10z" fill="currentColor" /></svg>}
            </button>
            {words}
            {h.more}
          </div>
        ) : words}
        {problem && <p className="review-problem">{problem}</p>}
        {compare}
        <div className="player-change-actions">{actions}</div>
      </section>
    );
  }
  return (
    <section className="player-change review-bar" aria-label={t('studio.change.label')}>
      <div className="player-change-text">
        <strong>{summary}</strong>
        <span>{status}</span>
        {problem}
      </div>
      <div className="player-change-actions">{compare}{actions}</div>
    </section>
  );
}
