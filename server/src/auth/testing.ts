// Test helpers for hosted mode: an app wired like `SHAWARMA_MODE=hosted` against the local fake Google
// (devOidc.ts) and a fake Polar, and a real sign-in through it that returns the session cookie.
import path from 'node:path';
import { MAIL_CONSENT_VERSION } from '@shawarma/shared';
import { fakeClient } from '../ai/fake';
import { MemoryKeyStore } from '../ai/keystore';
import { FakePolarApi } from '../billing/polar';
import type { AppDeps } from '../http/routes';
import type { HostedDeps } from '../http/hosted';
import type { Kit } from '../testkit';
import { DEV_OIDC_CLIENT, startDevOidc, type DevOidc } from './devOidc';

export const PUBLIC_URL = 'http://localhost:5173';
export const TEST_SECRET = 'test-session-secret-0123456789-abcdefghij';
export const ORIGIN = { origin: PUBLIC_URL };

export const startTestOidc = (): Promise<DevOidc> => startDevOidc({ port: 0, log: () => {} });

export function hostedTestDeps(kit: Kit, oidcUrl: string, over: Partial<HostedDeps> = {}, app: Partial<AppDeps> = {}): AppDeps {
  const hosted: HostedDeps = {
    publicUrl: PUBLIC_URL,
    sessionSecret: TEST_SECRET,
    secureCookies: false,
    google: { clientId: DEV_OIDC_CLIENT.id, clientSecret: DEV_OIDC_CLIENT.secret, issuer: oidcUrl },
    polar: new FakePolarApi(),
    webhookSecret: 'whsec_' + Buffer.from('test-webhook-secret').toString('base64'),
    products: { month: 'prod_month', year: 'prod_year' },
    globalCapUsd: 50,
    trialCapUsd: 3,
    tasteCapUsd: 1,
    ...over,
  };
  return {
    ...kit.deps(Infinity),
    client: () => fakeClient([{ text: 'Sure.' }]),
    keys: new MemoryKeyStore('sk-ant-api03-company-key-not-real-0000'),
    verifyKey: async () => {},
    appPorts: [5173],
    serverPort: 8787,
    uploads: { dir: path.join(kit.root, '.uploads'), statfs: async () => ({ bavail: 1e12, bsize: 1 }) },
    hosted,
    ...app,
  };
}

type Requester = { request(input: string, init?: RequestInit): Response | Promise<Response> };

/** Cookie header value from a response's Set-Cookie headers (name=value pairs only). */
export const cookiesOf = (r: Response) => r.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => !/=$/.test(c)).join('; ');

export interface SignInOptions { email?: string; name?: string; verified?: boolean; sub?: string; returnTo?: string; cancel?: boolean;
  /** The sign-up sheet's "Email me about my track" was ticked (/auth/google?mail=1). */
  mail?: boolean;
  /** The version of the tick's words the page says it showed (default: today's, as today's page sends; null: a page from before). */
  mailVersion?: string | null;
  /** The headers of the first request (/auth/google), instead of what the site's own sheet sends with a tick. */
  startHeaders?: Record<string, string> }

/**
 * Walks the sign-in like a browser: /auth/google on the app, the fake provider's form, back to the
 * callback with the sign-in cookie. Returns the callback's response (a redirect) and the session cookie.
 */
export async function signIn(app: Requester, o: SignInOptions = {}): Promise<{ res: Response; cookie: string; location: string }> {
  const query = new URLSearchParams({ ...(o.returnTo ? { return: o.returnTo } : {}), ...(o.mail ? { ...(o.mailVersion === null ? {} : { mv: o.mailVersion ?? MAIL_CONSENT_VERSION }), mail: '1' } : {}) }).toString();
  // the tick comes from the site's own sign-up sheet: the browser says so (o.startHeaders: what another sender says)
  const start = await app.request(`/auth/google${query ? `?${query}` : ''}`, { headers: o.startHeaders ?? (o.mail ? { 'sec-fetch-site': 'same-origin' } : {}) });
  if (start.status !== 302) throw new Error(`/auth/google answered ${start.status}`);
  const signinCookie = cookiesOf(start);
  const authorize = start.headers.get('location')!;
  const page = await fetch(authorize);
  const action = /action="([^"]+)"/.exec(await page.text())?.[1];
  if (!action) throw new Error('no sign-in form');
  const form = new URLSearchParams({ email: o.email ?? 'tester@example.com', name: o.name ?? 'Test Person', action: o.cancel ? 'cancel' : 'allow' });
  if (o.verified !== false) form.set('email_verified', '1');
  if (o.sub) form.set('sub', o.sub);
  const back = await fetch(new URL(action, authorize), { method: 'POST', body: form, redirect: 'manual' });
  const callback = new URL(back.headers.get('location')!);
  const res = await app.request(callback.pathname + callback.search, { headers: { cookie: signinCookie } });
  return { res, cookie: cookiesOf(res), location: res.headers.get('location') ?? '' };
}
