import { expect, test } from 'vitest';
import { loadModeConfig, ModeConfigError } from './mode';

const hosted = {
  SHAWARMA_MODE: 'hosted',
  PUBLIC_URL: 'https://shawarma.example/',
  GOOGLE_CLIENT_ID: 'cid',
  GOOGLE_CLIENT_SECRET: 'csecret',
  SESSION_SECRET: 'x'.repeat(40),
  ANTHROPIC_API_KEY: 'sk-ant-api03-not-real',
  POLAR_ACCESS_TOKEN: 'polar',
  POLAR_WEBHOOK_SECRET: 'whsec_x',
  POLAR_PRODUCT_PRO_MONTHLY: 'pm',
  POLAR_PRODUCT_PRO_YEARLY: 'py',
  POLAR_SERVER: 'sandbox',
  RESEND_API_KEY: 're_not_real',
};

test('local is the default and needs nothing', () => {
  expect(loadModeConfig({})).toEqual({ mode: 'local', fakeAi: false });
  expect(loadModeConfig({ SHAWARMA_MODE: 'LOCAL', SHAWARMA_FAKE_AI: '1' })).toEqual({ mode: 'local', fakeAi: true });
  expect(() => loadModeConfig({ SHAWARMA_MODE: 'cloud' })).toThrow(/local or hosted/);
});

test('hosted refuses to start without its settings, naming every missing one (never values)', () => {
  let msg = '';
  try { loadModeConfig({ SHAWARMA_MODE: 'hosted', GOOGLE_CLIENT_SECRET: 'super-secret-value' }); } catch (e) { msg = (e as Error).message; }
  expect(msg).toMatch(/PUBLIC_URL, GOOGLE_CLIENT_ID, SESSION_SECRET, ANTHROPIC_API_KEY \(or SHAWARMA_FAKE_AI=1\), POLAR_ACCESS_TOKEN, POLAR_WEBHOOK_SECRET, POLAR_PRODUCT_PRO_MONTHLY, POLAR_PRODUCT_PRO_YEARLY/);
  expect(msg).not.toMatch(/GOOGLE_CLIENT_SECRET/);
  expect(msg).not.toMatch(/super-secret-value/);
  // fake AI needs no company key
  const { ANTHROPIC_API_KEY: _, ...noKey } = hosted;
  expect(loadModeConfig({ ...noKey, PUBLIC_URL: 'http://localhost:5173', SHAWARMA_FAKE_AI: '1' })).toMatchObject({ mode: 'hosted', anthropicKey: null, fakeAi: true });
  expect(() => loadModeConfig(noKey)).toThrow(ModeConfigError);
});

test('hosted reads PUBLIC_URL, the issuer and cookie security', () => {
  const c = loadModeConfig(hosted);
  expect(c).toMatchObject({
    mode: 'hosted', publicUrl: 'https://shawarma.example', publicOrigin: 'https://shawarma.example', secureCookies: true,
    google: { clientId: 'cid', clientSecret: 'csecret', issuer: 'https://accounts.google.com' },
    billing: { server: 'sandbox', products: { month: 'pm', year: 'py' }, publicUrl: 'https://shawarma.example' },
  });
  const local = loadModeConfig({ ...hosted, PUBLIC_URL: 'http://localhost:5173', GOOGLE_ISSUER: 'http://127.0.0.1:8791' });
  expect(local).toMatchObject({ publicUrl: 'http://localhost:5173', secureCookies: false, google: { issuer: 'http://127.0.0.1:8791' } });
  expect(() => loadModeConfig({ ...hosted, PUBLIC_URL: 'http://shawarma.example' })).toThrow(/https/);
  expect(() => loadModeConfig({ ...hosted, PUBLIC_URL: 'https://shawarma.example/app' })).toThrow(/without a path/);
  expect(() => loadModeConfig({ ...hosted, SESSION_SECRET: 'short' })).toThrow(/at least 32/);
  expect(() => loadModeConfig({ ...hosted, POLAR_SERVER: 'live' })).toThrow(/POLAR_SERVER/);
});

test('a public PUBLIC_URL refuses the local fakes, a silent Polar server and missing email', () => {
  const refuse = (extra: Record<string, string | undefined>) => {
    try { loadModeConfig({ ...hosted, ...extra }); } catch (e) { return (e as Error).message; }
    return '';
  };
  expect(refuse({ SHAWARMA_FAKE_AI: '1' })).toMatch(/SHAWARMA_FAKE_AI must be unset/);
  expect(refuse({ POLAR_API_URL: 'http://127.0.0.1:8790' })).toMatch(/POLAR_API_URL must be unset/);
  expect(refuse({ GOOGLE_ISSUER: 'http://127.0.0.1:8791' })).toMatch(/GOOGLE_ISSUER must be unset/);
  expect(refuse({ POLAR_SERVER: undefined })).toMatch(/POLAR_SERVER must be set/);
  expect(refuse({ RESEND_API_KEY: undefined })).toMatch(/RESEND_API_KEY must be set/);
  expect(refuse({ SHAWARMA_DEV_MAIL_DIR: '/tmp/mail' })).toMatch(/SHAWARMA_DEV_MAIL_DIR must be unset/);
  // all at once, one message
  expect(refuse({ SHAWARMA_FAKE_AI: '1', POLAR_SERVER: undefined }).split(';')).toHaveLength(2);
  // the real issuer spelled out is fine; localhost keeps every fake
  expect(refuse({ GOOGLE_ISSUER: 'https://accounts.google.com/' })).toBe('');
  expect(refuse({ PUBLIC_URL: 'http://localhost:5173', SHAWARMA_DEV_MAIL_DIR: '/tmp/mail', SHAWARMA_FAKE_AI: '1', POLAR_API_URL: 'http://127.0.0.1:8790', GOOGLE_ISSUER: 'http://127.0.0.1:8791', POLAR_SERVER: undefined, RESEND_API_KEY: undefined })).toBe('');
});
