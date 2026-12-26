// The laptop link page: loading the page only asks whose link it is; nothing signs in until the person presses "Open
// my track", which shows the masked address, and says so when this browser has another account.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { LinkPage, postLink, unrepeated } from './LinkPage';

const page = (initial: Parameters<typeof LinkPage>[0]['initial']) => renderToStaticMarkup(<LinkPage token={'t'.repeat(43)} initial={initial} />);

test('loading the page uses nothing: its first request is the peek, and the open request is only in the button\'s handler', () => {
  const src = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'LinkPage.tsx'), 'utf8');
  const effect = /useEffect\(\(\) => \{([\s\S]*?)\n {2}\}, \[\]\);/.exec(src)?.[1] ?? '';
  expect(effect).toContain("'/auth/link/peek'");
  expect(effect).not.toContain('/auth/link/open');
  expect(effect).not.toContain('open(');
  expect(page({ kind: 'checking' })).toContain('Checking the link');
  expect(page({ kind: 'checking' })).not.toContain('<button');
});

test('ready: the masked address, an "Open my track" button and a way home; another account here is said plainly', () => {
  const html = page({ kind: 'ready', email: 'a***@example.com', otherAccount: false });
  expect(html).toContain('This link signs you in as a***@example.com.');
  expect(html).toContain('>Open my track</button>');
  expect(html).toContain('Not your email address? Do not open it.');
  expect(html).not.toContain('another account');
  const other = page({ kind: 'ready', email: 'a***@example.com', otherAccount: true });
  expect(other).toContain('This browser is signed in to another account. Opening the link signs you out of it.');
});

test('postLink reads the peek answer and error answers', async () => {
  const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  expect(await postLink('/auth/link/peek', {}, answer(200, { ok: true, email: 'a***@x.y', otherAccount: true }))).toEqual({ ok: true, email: 'a***@x.y', otherAccount: true });
  expect(await postLink('/auth/link/open', {}, answer(409, { error: 'E', code: 'other_account' }))).toEqual({ ok: false, error: 'E', code: 'other_account', canResend: false });
  expect(await postLink('/auth/link/peek', {}, answer(400, { error: 'U', code: 'used', canResend: true }))).toMatchObject({ code: 'used', canResend: true });
});

test('a failed link: the sentence under the heading does not say the heading again', () => {
  expect(unrepeated("This link doesn't work. Check that you opened the whole link from the email.", "This link doesn't work")).toBe('Check that you opened the whole link from the email.');
  expect(unrepeated('This link has expired. Links work for 7 days.', 'This link has run out')).toBe('This link has expired. Links work for 7 days.');
  expect(unrepeated("This link doesn't work", "This link doesn't work")).toBe("This link doesn't work");
});
