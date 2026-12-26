import Anthropic from '@anthropic-ai/sdk';
import { afterEach, expect, test } from 'vitest';
import { anthropicFor, KeyRejectedError, scrubEnvCredentials, verifyAnthropicKey } from './anthropic';

const KEY = 'sk-ant-api03-fake-test-key-0000-abcd';
const saved = { ...process.env };
afterEach(() => { process.env = { ...saved }; });

test('the client uses only the given key, never env credentials or base URL', () => {
  process.env.ANTHROPIC_API_KEY = 'sk-ant-from-env';
  process.env.ANTHROPIC_AUTH_TOKEN = 'token-from-env';
  process.env.ANTHROPIC_BASE_URL = 'https://evil.example';
  const c = anthropicFor(KEY);
  expect(c.apiKey).toBe(KEY);
  expect(c.authToken).toBeNull();
  expect(c.baseURL).toBe('https://api.anthropic.com');
});

test('scrubEnvCredentials removes env credentials', () => {
  const env: NodeJS.ProcessEnv = { ANTHROPIC_API_KEY: 'x', ANTHROPIC_AUTH_TOKEN: 'y', PATH: '/bin' };
  scrubEnvCredentials(env);
  expect(env).toEqual({ PATH: '/bin' });
});

const models = (impl: (p: unknown) => Promise<unknown>) => ({ models: { list: impl } }) as any;

test('verify: lists one model with the key', async () => {
  let params: unknown;
  await verifyAnthropicKey(KEY, models(async (p) => { params = p; return {}; }));
  expect(params).toEqual({ limit: 1 });
});

test('verify: a 401 becomes KeyRejectedError with the API message', async () => {
  const apiErr = Anthropic.APIError.generate(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, undefined, new Headers());
  const err = await verifyAnthropicKey(KEY, models(async () => { throw apiErr; })).catch((e) => e);
  expect(err).toBeInstanceOf(KeyRejectedError);
  expect(err.message).toBe('invalid x-api-key');
});

test('verify: network failures are not reported as a bad key', async () => {
  const err = await verifyAnthropicKey(KEY, models(async () => { throw new Anthropic.APIConnectionError({ message: 'Connection error.' }); })).catch((e) => e);
  expect(err).not.toBeInstanceOf(KeyRejectedError);
  expect(err.message).toContain('could not reach the Anthropic API');
});
