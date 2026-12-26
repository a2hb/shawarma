// The contact page opened from the app's Help & feedback (/contact?from=app): the signed-in person's
// email goes in the email field, so they are not asked for it again. Only then is /api/me asked (every
// other visitor is signed out and would only get a 401).
export async function prefillContact(doc: Document, search: string, fetchMe: () => Promise<Response> = () => fetch('/api/me')): Promise<void> {
  if (new URLSearchParams(search).get('from') !== 'app') return;
  const field = doc.querySelector<HTMLInputElement>('#contact-email');
  if (!field || field.value) return;
  try {
    const res = await fetchMe();
    if (!res.ok) return;
    const me = (await res.json()) as { user?: { email?: unknown } };
    if (typeof me.user?.email === 'string' && !field.value) field.value = me.user.email;
  } catch { /* offline or signed out: the field stays empty */ }
}

// "Report this problem" in the app (feedback/report.ts) opens /contact?from=app&problem=<the report>: the
// form becomes a problem report with that text in the message, ready to send or add to.
export function prefillProblem(doc: Document, search: string): void {
  const problem = new URLSearchParams(search).get('problem')?.slice(0, 4000);
  if (!problem) return;
  const kind = doc.querySelector<HTMLInputElement>('input[name="kind"][value="problem"]');
  if (kind) kind.checked = true;
  const message = doc.querySelector<HTMLTextAreaElement>('#contact-message');
  if (message && !message.value) message.value = problem;
}

// "Ask for a track" on the by-hand offer's page (landing/MadeForYou.tsx) opens /contact?request=<the questions>: the
// form becomes "A question" (the "request" kind means a data or refund request) with those lines in the message,
// ready to fill in and send (the same form, its spam trap, the same way out).
export function prefillRequest(doc: Document, search: string): void {
  const request = new URLSearchParams(search).get('request')?.slice(0, 1000);
  if (!request) return;
  const kind = doc.querySelector<HTMLInputElement>('input[name="kind"][value="question"]');
  if (kind) kind.checked = true;
  const message = doc.querySelector<HTMLTextAreaElement>('#contact-message');
  if (message && !message.value) message.value = request;
}

type Beacon = (url: string, json: string) => boolean;
/** sendBeacon with a JSON body (it survives the page leaving as the form posts). */
const sendJson: Beacon = (url, json) => navigator.sendBeacon(url, new Blob([json], { type: 'application/json' }));
/**
 * A problem sent from the app (signed in) also goes to our own database. Only problems, only from the app (signed
 * out, the endpoint would refuse it).
 */
export function copyProblemReports(doc: Document, search: string, beacon: Beacon = sendJson): void {
  if (new URLSearchParams(search).get('from') !== 'app') return;
  const form = doc.querySelector<HTMLFormElement>('form.ld-contact');
  // once per form: the prerendered page's script and the React page may both run this
  if (!form || form.dataset?.reportCopy) return;
  if (form.dataset) form.dataset.reportCopy = '1';
  form.addEventListener('submit', () => {
    if (doc.querySelector<HTMLInputElement>('input[name="kind"]:checked')?.value !== 'problem') return;
    const text = doc.querySelector<HTMLTextAreaElement>('#contact-message')?.value.trim().slice(0, 4000);
    if (!text) return;
    const body = JSON.stringify({ text, page: '/contact' });
    try { beacon('/api/feedback/report', body); } catch { /* never in the way of sending */ }
  });
}
