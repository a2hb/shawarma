// The Development page and the consent screen as they render.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { developerApi, usageLine, type DeveloperSummary } from './api';
import { DevelopmentPage } from './DevelopmentPage';
import { ConsentScreen, ConsentSignIn } from './ConsentScreen';
import { consentAccount, consentRequestId, googleSignInHref } from './ConsentPage';
import { signInHref } from '../Root';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = new Date().toISOString();
const zero = { requests: 0, composes: 0, writes: 0, exports: 0, costUsd: 0 };
const summary = (o: Partial<DeveloperSummary> = {}): DeveloperSummary => ({
  keys: [], connections: [], plan: 'free', mcpUrl: 'http://localhost:5173/mcp', apiUrl: 'http://localhost:5173/v1', scopes: [],
  limits: { songsPerDay: 30, writesPerDay: 300, checksPerDay: 300, maxProjects: 3, maxKeys: 20, canCompose: true, canExport: false, freeReplies: { total: 5, left: 5 } },
  ...o,
});
const page = (initial: Parameters<typeof DevelopmentPage>[0]['initial'], start?: 'list' | 'new' | 'created' | 'revoke') =>
  renderToStaticMarkup(<DevelopmentPage api={developerApi(async () => new Response('{}'))} initial={initial} {...(start ? { start } : {})} />);

test('loading: a skeleton in place of the lists, busy for screen readers, no "New key" yet', () => {
  const html = page({ state: 'loading' });
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain('dev-skeleton');
  expect(html).not.toContain('>New key<');
});

test('an error says what went wrong and offers to try again', () => {
  const html = page({ state: 'error', message: "Couldn't reach Shawarma." });
  expect(html).toMatch(/role="alert"[^>]*>.*Could not load your keys.*Couldn&#x27;t reach Shawarma\./);
  expect(html).toContain('>Try again<');
});

test('empty: no keys and no apps, each said in words; the Free note has the server\'s numbers', () => {
  const html = page({ state: 'ready', data: summary() });
  expect(html).toContain('No keys yet.');
  expect(html).toContain('No apps connected.');
  expect(html).toContain('>Free<');
  expect(html).toContain('Up to 30 tracks a day, and they count toward your 3 projects.');
  expect(html).toContain('>New key<');
  // the setup lines use the server's own address
  expect(html).toContain('claude mcp add --transport http shawarma http://localhost:5173/mcp');
});

test('the Pro note, and keys and apps with their real use', () => {
  const html = page({ state: 'ready', data: summary({
    plan: 'pro',
    keys: [{ id: 'k1', name: 'Claude Code', last4: 'Ab12', scopes: ['songs:read'], createdAt: '2026-10-12T10:00:00Z', lastUsedAt: NOW, usage: { ...zero, requests: 4, composes: 1, costUsd: 0.25 } }],
    connections: [{ id: 'c1', clientName: 'Claude', clientId: 'shc_x', redirectHost: 'claude.ai', scopes: ['songs:read'], createdAt: '2026-10-28T10:00:00Z', lastUsedAt: null, usage: zero }],
  }) });
  expect(html).toContain('>Pro<');
  expect(html).toContain('Shawarma composes from your words');
  expect(html).toContain('shk_…Ab12');
  expect(html).toContain('Created 12 Oct 2026 · Last used just now');
  expect(html).toContain('4 calls (1 composed) · $0.25 of your chat use · last 30 days');
  expect(html).toContain('Claude</span>');
  expect(html).toContain('claude.ai');
});

test('a new key is shown once, in the copy box and in the setup lines', () => {
  const data = summary({ keys: [{ id: 'k1', name: 'Cursor', last4: 'WXYZ', scopes: [], createdAt: NOW, lastUsedAt: null, usage: zero }] });
  const html = page({ state: 'ready', data }, 'created');
  expect(html).toContain('Copy your new key now');
  expect(html).toContain('This is the only time you will see “Cursor”');
});

test('use in words', () => {
  expect(usageLine(zero)).toBe('Not used in the last 30 days');
  expect(usageLine({ requests: 1, composes: 0, writes: 1, exports: 1, costUsd: 0 })).toBe('1 call (1 written, 1 downloaded) · no chat use · last 30 days');
});

test('the calls: the session routes of the Development page and the consent screen', async () => {
  const calls: [string, string][] = [];
  const api = developerApi(async (url, init) => {
    calls.push([String(url), init?.method ?? 'GET']);
    return new Response(JSON.stringify(String(url).includes('requests') && init?.method === 'POST' ? { redirect: 'https://claude.ai/cb?code=x' } : { key: {}, secret: 's' }), { status: 200 });
  });
  await api.summary(); await api.createKey('A'); await api.revokeKey('k 1'); await api.disconnect('c1'); await api.request('r1');
  expect(await api.decide('r1', true)).toBe('https://claude.ai/cb?code=x');
  expect(calls).toEqual([
    ['/api/developer', 'GET'], ['/api/developer/keys', 'POST'], ['/api/developer/keys/k%201', 'DELETE'], ['/api/developer/connections/c1', 'DELETE'],
    ['/api/oauth/requests/r1', 'GET'], ['/api/oauth/requests/r1', 'POST'],
  ]);
  const failing = developerApi(async () => new Response(JSON.stringify({ error: 'You can have at most 20 keys.' }), { status: 409 }));
  await expect(failing.createKey('x')).rejects.toThrow('You can have at most 20 keys.');
});

const request = (name: string, redirectHost: string, verified: boolean, localOnly = false) => ({
  client: { name, from: null, redirectHost, localOnly, verified },
  scopes: (['songs:read', 'songs:write', 'songs:compose', 'audio:export'] as const).map((scope) => ({ scope, says: '' })),
});
const account = { name: 'Sam', email: 'sam@example.com', plan: 'Pro' as const, allowance: '69% left this month' };

test('consent: a known connector is marked verified, with no warning', () => {
  const html = renderToStaticMarkup(<ConsentScreen request={request('Claude', 'claude.ai', true)} account={account} />);
  expect(html).toContain('Allow Claude to use your Shawarma?');
  expect(html).toContain('Verified connector');
  expect(html).not.toContain('Shawarma does not know this app');
  expect(html).toContain('from your chat use <span class="consent-dim">(69% left this month)</span>');
  expect(html).toContain('See or change your billing or plan');
  expect(html).toContain('Allow takes you back to claude.ai');
  expect(html).toContain('on the Development page');
});

test('consent: an unknown app gets a clear warning; an app on this computer says so', () => {
  const other = renderToStaticMarkup(<ConsentScreen request={request('Claude', 'claude.ai.evil.example', false)} account={account} />);
  expect(other).not.toContain('Verified connector');
  expect(other).toContain('Shawarma does not know this app.');
  expect(other).toContain('you trust claude.ai.evil.example');
  const local = renderToStaticMarkup(<ConsentScreen request={request('Inspector', 'localhost:6274', false, true)} account={account} />);
  expect(local).toContain('This app runs on your own computer');
});

test('consent, signed out: Google and email, both coming back to this request', () => {
  expect(consentRequestId('?request=abcdefghijklmnopqrstuv')).toBe('abcdefghijklmnopqrstuv');
  expect(consentRequestId('?request=../x')).toBeNull();
  expect(googleSignInHref('abcdefghijklmnopqrstuv')).toBe('/auth/google?return=%2Fconsent%3Frequest%3Dabcdefghijklmnopqrstuv');
  const html = renderToStaticMarkup(<ConsentSignIn googleHref={googleSignInHref('abcdefghijklmnopqrstuv')} onEmail={() => {}} />);
  expect(html).toContain('>Continue with Google<');
  expect(html).toContain('>Continue with email<');
});

test('consent: the account line shows the allowance left, or the free replies', () => {
  const me = (plan: 'free' | 'pro') => ({ mode: 'hosted', plan, user: { id: 'u', email: 'a@b.c', name: 'A', avatarUrl: null },
    billing: { plan, usedPercent: 31, ...(plan === 'free' ? { freeReplies: { total: 5, left: 2 } } : {}) } } as never);
  expect(consentAccount(me('pro')).allowance).toBe('69% left this month');
  expect(consentAccount(me('free'))).toMatchObject({ plan: 'Free', allowance: '2 of 5 free changes left this week' });
});

test('the Development page signs in and comes back', () => {
  expect(signInHref('/development', '')).toBe('/auth/google?return=%2Fdevelopment');
});
