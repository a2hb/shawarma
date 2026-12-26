// "Report this problem": an error the app shows links to the contact page (/contact?from=app&problem=…),
// which opens as a problem report with the error, the page and the time already written, and the
// signed-in email filled in (landing/contactPrefill.ts). The person adds a line if they like and sends it.
import { defaultLinks } from '../landing/contact';
import { t } from '../i18n';

/** The longest problem text put in the link (the form takes 4000; room is left for their own words). */
export const PROBLEM_MAX = 1500;

/** The report's text: what the app said, where, and when. */
export function problemText(error: string, where: string, now: Date = new Date()): string {
  const said = error.trim().slice(0, PROBLEM_MAX);
  return t('studio.report.text', { said, where, time: now.toISOString().replace(/\.\d+Z$/, 'Z') });
}

/** The contact page's address for reporting `error`. */
export function reportProblemUrl(error: string, where: string = location.pathname, now?: Date): string {
  return `${defaultLinks.contact}?${new URLSearchParams({ from: 'app', problem: problemText(error, where, now) })}`;
}
