// The public site's two forms: "Notify me" (coming-soon builds, SHAWARMA_COMING_SOON=1) and the contact
// form (/contact, every build). Plain HTML forms, so they work without JavaScript: the site's vhost hands
// them to the operator's account service, which answers with a 303 back (/?notify=ok|error#notify,
// /contact?feedback=ok|error); seo/client.ts shows the matching line.

import { t } from '../i18n';

/** Status lines per form, fixed text keyed by the code in the URL (never text from the URL itself). Getters: the words
 *  are read in the page's language when shown. */
export const FORM_STATUS = {
  notify: {
    get ok() { return t('site.form.notifyOk'); },
    get error() { return t('site.form.notifyError'); },
  },
  feedback: {
    get ok() { return t('site.form.feedbackOk'); },
    get error() { return t('site.form.feedbackError'); },
  },
};
export type SoonForm = keyof typeof FORM_STATUS;

/** Bots fill in every field; people never see this one. */
export function Honeypot() {
  return (
    <div className="ld-hp" aria-hidden="true">
      <label>{t('site.form.honeypot')} <input name="website" tabIndex={-1} autoComplete="off" /></label>
    </div>
  );
}

export function NotifyForm() {
  return (
    <form className="ld-form ld-notify" id="notify" method="post" action="/interest">
      <label htmlFor="notify-email" className="ld-form-label">{t('site.form.notifyLabel')}</label>
      <div className="ld-form-row">
        <input id="notify-email" name="email" type="email" required maxLength={254} autoComplete="email" placeholder={t('site.form.emailPlaceholder')} />
        <button type="submit" className="ld-pill ld-pill-big">{t('site.form.notifyMe')}</button>
      </div>
      <Honeypot />
      <p className="ld-form-status" role="status" data-form-status="notify" />
      <p className="ld-form-hint">{t('site.form.notifyHint')}</p>
    </form>
  );
}

/** Shows the status line the redirect asked for (seo/client.ts, after a form post). */
export function showFormStatus(doc: Document, search: string): void {
  const q = new URLSearchParams(search);
  for (const form of Object.keys(FORM_STATUS) as SoonForm[]) {
    const code = q.get(form);
    const el = doc.querySelector<HTMLElement>(`[data-form-status="${form}"]`);
    if (!el || (code !== 'ok' && code !== 'error')) continue;
    el.textContent = FORM_STATUS[form][code];
    el.dataset.tone = code;
  }
}
