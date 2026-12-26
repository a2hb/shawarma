// The contact page (/contact): the one way to reach us. Questions, suggestions, problems and requests
// (your data, a refund, the source code) all go through this form; no email address is published.
import { useEffect } from 'react';
import { DocPage, type DocPageProps } from './DocPage';
import { copyProblemReports, prefillContact, prefillProblem, prefillRequest } from './contactPrefill';
import { Honeypot } from './SoonForms';
import { t, type MessageKey } from '../i18n';

/** The kinds of message (the form's `kind` values); their words are site.contact.kind.<value>. */
export const CONTACT_KINDS = ['question', 'suggestion', 'problem', 'request'] as const;

export function Contact({ links }: DocPageProps) {
  // the prerendered page does this in seo/client.ts; here when the app itself shows the page
  useEffect(() => { prefillProblem(document, location.search); prefillRequest(document, location.search); copyProblemReports(document, location.search); void prefillContact(document, location.search); }, []);
  return (
    <DocPage title={t('site.contact.title')} links={links}>
      <p className="ld-lede">{t('site.contact.lede')}</p>
      <form className="ld-form ld-contact" method="post" action="/feedback">
        <fieldset className="ld-kinds">
          <legend className="ld-form-label">{t('site.contact.what')}</legend>
          {CONTACT_KINDS.map((k, i) => (
            <label key={k}><input type="radio" name="kind" value={k} defaultChecked={i === 0} /> {t(`site.contact.kind.${k}` as MessageKey)}</label>
          ))}
        </fieldset>
        <label htmlFor="contact-message" className="ld-form-label">{t('site.contact.message')}</label>
        <textarea id="contact-message" name="message" required maxLength={4000} rows={6} />
        <label htmlFor="contact-email" className="ld-form-label">{t('site.contact.email')} <span className="ld-optional">{t('site.contact.emailOptional')}</span></label>
        <input id="contact-email" name="email" type="email" maxLength={254} autoComplete="email" placeholder={t('site.form.emailPlaceholder')} />
        <Honeypot />
        <div className="ld-form-actions">
          <button type="submit" className="ld-pill ld-pill-big">{t('site.contact.send')}</button>
          <p className="ld-form-status" role="status" data-form-status="feedback" />
        </div>
      </form>
    </DocPage>
  );
}
