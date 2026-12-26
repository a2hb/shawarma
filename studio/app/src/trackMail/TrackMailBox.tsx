// "One track a week by email" on the daily and library pages (server/src/trackMail/ has the rules): one field and one
// button, nothing else asked. Shown only when the server offers it (a switch in Settings). The answer is the same for
// every address, so the words say what to do next and never whether the address was known.
import { useEffect, useId, useState } from 'react';
import { ServerError } from '../api';
import { href, lang, t } from '../i18n';
import { rich } from '../i18n/rich';
import { track } from '../seo/track';
import { askTrackMail, trackMailOffered } from './api';
import './trackMail.css';

export function TrackMailBox({ page }: { page: 'daily' | 'library' }) {
  const id = useId();
  const [on, setOn] = useState<boolean | null>(null);
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'ask' | 'sending' | 'sent'>('ask');
  const [error, setError] = useState('');
  useEffect(() => { let off = false; void trackMailOffered().then((v) => { if (!off) setOn(v); }); return () => { off = true; }; }, []);
  if (on === false) return null;
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (state === 'sending') return;
    setState('sending'); setError('');
    try {
      await askTrackMail(email, lang(), page);
      track('track-mail-ask', { page });
      setState('sent');
    } catch (err) {
      setState('ask');
      setError(t(err instanceof ServerError && err.status === 429 ? 'chat.trackMail.tooMany' : err instanceof ServerError && err.status === 400 ? 'chat.trackMail.badEmail' : 'chat.trackMail.failed'));
    }
  };
  return (
    <section className={`track-mail${on ? '' : ' waiting'}`} aria-labelledby={id} data-testid="track-mail">
      <h2 id={id}>{t('chat.trackMail.title')}</h2>
      {state === 'sent' ? <p role="status">{t('chat.trackMail.sent')}</p> : (
        <>
          <p>{t('chat.trackMail.about')}</p>
          <form onSubmit={(e) => void send(e)}>
            <label className="visually-hidden" htmlFor={`${id}-email`}>{t('chat.trackMail.email')}</label>
            <input id={`${id}-email`} type="email" name="email" required maxLength={254} autoComplete="email" inputMode="email" dir="ltr" placeholder={t('site.form.emailPlaceholder')}
              value={email} onChange={(e) => setEmail(e.target.value)} aria-describedby={error ? `${id}-error` : undefined} />
            <button type="submit" className="btn btn-primary" disabled={state === 'sending'}>{t('chat.trackMail.button')}</button>
          </form>
          {error && <p id={`${id}-error`} className="track-mail-error" role="alert">{error}</p>}
          <p className="track-mail-note">{rich('chat.trackMail.note', { a: (c) => <a href={href('/privacy')}>{c}</a> })}</p>
        </>
      )}
    </section>
  );
}
