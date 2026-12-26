import { expect, test } from 'vitest';
import { copyProblemReports, prefillContact, prefillProblem, prefillRequest } from './contactPrefill';

const page = (value = '') => {
  const field = { value } as HTMLInputElement;
  return { doc: { querySelector: () => field } as unknown as Document, field };
};
const me = (body: unknown, ok = true) => async () => ({ ok, json: async () => body }) as Response;

test('from the app: the signed-in email fills the empty field', async () => {
  const { doc, field } = page();
  await prefillContact(doc, '?from=app', me({ user: { email: 'pat@example.com' } }));
  expect(field.value).toBe('pat@example.com');
});

test('not from the app, signed out, or already typed: nothing changes and /api/me is not asked needlessly', async () => {
  let asked = 0;
  const count = async () => { asked++; return { ok: false } as Response; };
  const a = page();
  await prefillContact(a.doc, '', count);
  expect(asked).toBe(0);
  await prefillContact(a.doc, '?from=app', count);
  expect(a.field.value).toBe('');
  const typed = page('mine@example.com');
  await prefillContact(typed.doc, '?from=app', me({ user: { email: 'other@example.com' } }));
  expect(typed.field.value).toBe('mine@example.com');
});

const form = (message = '') => {
  const els: Record<string, { value?: string; checked?: boolean }> = {
    'input[name="kind"][value="problem"]': { checked: false },
    '#contact-message': { value: message },
  };
  return { doc: { querySelector: (s: string) => els[s] ?? null } as unknown as Document, els };
};

test('a problem report from the app: kind is "A problem" and the message holds the report', () => {
  const { doc, els } = form();
  prefillProblem(doc, `?from=app&problem=${encodeURIComponent('What I saw: Export failed\nPage: /')}`);
  expect(els['input[name="kind"][value="problem"]'].checked).toBe(true);
  expect(els['#contact-message'].value).toBe('What I saw: Export failed\nPage: /');
});

test('no report, or a message already typed: the message is left alone', () => {
  const none = form();
  prefillProblem(none.doc, '?from=app');
  expect(none.els['#contact-message'].value).toBe('');
  expect(none.els['input[name="kind"][value="problem"]'].checked).toBe(false);
  const typed = form('my own words');
  prefillProblem(typed.doc, '?problem=x');
  expect(typed.els['#contact-message'].value).toBe('my own words');
});

test('a problem sent from the app also reaches our own database (the loop and the admin view read it); other kinds do not', () => {
  const sent: [string, string][] = [];
  const beacon = (url: string, json: string) => { sent.push([url, json]); return true; };
  let onSubmit: () => void = () => {};
  const els: Record<string, unknown> = {
    'form.ld-contact': { addEventListener: (_: string, f: () => void) => { onSubmit = f; } },
    'input[name="kind"]:checked': { value: 'problem' },
    '#contact-message': { value: 'What I saw: The reply was cut off\nPage: /app' },
  };
  const doc = { querySelector: (q: string) => els[q] ?? null } as unknown as Document;
  copyProblemReports(doc, '?from=app&problem=x', beacon);
  onSubmit();
  expect(sent).toEqual([['/api/feedback/report', JSON.stringify({ text: 'What I saw: The reply was cut off\nPage: /app', page: '/contact' })]]);
  // a question is not a problem report
  (els['input[name="kind"]:checked'] as { value: string }).value = 'question';
  onSubmit();
  expect(sent).toHaveLength(1);
  // signed out (not from the app): nothing is sent to us, the inbox still gets it
  const before = sent.length;
  copyProblemReports(doc, '', beacon);
  expect(sent).toHaveLength(before);
});

const requestForm = (message = '') => {
  const els: Record<string, { value?: string; checked?: boolean }> = {
    'input[name="kind"][value="question"]': { checked: false },
    '#contact-message': { value: message },
  };
  return { doc: { querySelector: (s: string) => els[s] ?? null } as unknown as Document, els };
};

test('"Ask for a track" (the made-for-you page): kind is "A question" and the message holds the questions', () => {
  const { doc, els } = requestForm();
  prefillRequest(doc, `?request=${encodeURIComponent('I want a track made for my video.\nThe style I want:')}`);
  expect(els['input[name="kind"][value="question"]'].checked).toBe(true);
  expect(els['#contact-message'].value).toBe('I want a track made for my video.\nThe style I want:');
  const typed = requestForm('my own words');
  prefillRequest(typed.doc, '?request=x');
  expect(typed.els['#contact-message'].value).toBe('my own words');
  const none = requestForm();
  prefillRequest(none.doc, '');
  expect(none.els['input[name="kind"][value="question"]'].checked).toBe(false);
});
