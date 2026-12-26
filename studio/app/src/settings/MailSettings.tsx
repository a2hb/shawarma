import { useEffect, useState } from 'react';
import { getTrackMail, setTrackMail } from '../api';
import { t } from '../i18n';
import { appErrorText } from '../songs/pageError';

/**
 * Emails about my track (hosted accounts): the switch for the answer the person gave on the sign-up sheet
 * ("Email me about my track", seo/emailSignIn.ts; server: users.mail_consent), with the same words, so it can be
 * turned off, or on, at any time. Hidden until the server answers (the local app has no such route).
 */
export function MailSettings() {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { getTrackMail().then((r) => setOn(r.trackMail)).catch(() => setOn(null)); }, []);
  if (on === null) return null;

  const toggle = async (next: boolean) => {
    setBusy(true); setError(null);
    try { setOn((await setTrackMail(next)).trackMail); } catch (e) { setError(appErrorText(e)); } finally { setBusy(false); }
  };
  return (
    <section className="modal-section">
      <h3>{t('studio.mail.title')}</h3>
      <label className="switch-row settings-check">
        <span>{t('site.keep.mailTitle')}</span>
        <input type="checkbox" switch="" role="switch" checked={on} disabled={busy} onChange={(e) => void toggle(e.target.checked)} />
      </label>
      <p className="muted">{t('site.keep.mailLine')}</p>
      {error && <div role="status" className="err-text">{error}</div>}
    </section>
  );
}
