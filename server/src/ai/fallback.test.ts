import Anthropic from '@anthropic-ai/sdk';
import { expect, test } from 'vitest';
import { backupFromEnv, backupParams, backupReachability, isLimitError, withBackup } from './fallback';
import type { StreamClient } from './agent';
import { costUsd } from './usage';

const apiError = (status: number, type: string, message: string) =>
  Anthropic.APIError.generate(status, { error: { type, message } }, message, new Headers());

/** A stream that emits its events on finalMessage, then resolves `msg` or rejects `error`. */
function fakeClient(script: { msg?: any; error?: unknown; started?: boolean; text?: string }[]) {
  const calls: any[] = [];
  const client: StreamClient = {
    stream(params: any) {
      const turn = script[Math.min(calls.length, script.length - 1)];
      calls.push(params);
      const on: Record<string, ((...a: any[]) => void)[]> = {};
      const s: any = {
        on(ev: string, cb: any) { (on[ev] ??= []).push(cb); return s; },
        async finalMessage() {
          if (turn.started) for (const cb of on.streamEvent ?? []) cb({ type: 'message_start' }, {});
          if (turn.text) for (const cb of on.text ?? []) cb(turn.text);
          if (turn.error) throw turn.error;
          return turn.msg;
        },
      };
      return s;
    },
  };
  return { client, calls };
}

const params = {
  model: 'claude-opus-5-5', betas: ['x'], fallbacks: 'default', output_config: { effort: 'medium' }, max_tokens: 10,
  messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: [{ type: 'thinking', thinking: 't', signature: 's' }, { type: 'text', text: 'a' }] }],
};
const backupReply = { model: 'other/model', content: [{ type: 'thinking', thinking: 'mine' }, { type: 'text', text: 'from the backup' }], usage: { input_tokens: 5, output_tokens: 3 }, stop_reason: 'end_turn' };

test('a spend-limit refusal before the reply goes to the backup: its model, no Anthropic-only options, no thinking either way; then it stays there', async () => {
  const claude = fakeClient([{ error: apiError(400, 'invalid_request_error', 'You have reached your specified API usage limits.') }]);
  const backup = fakeClient([{ msg: backupReply, text: 'from the backup' }]);
  const seen: unknown[] = [];
  const c = withBackup(claude.client, backup.client, 'other/model', (e) => seen.push(e));
  const s = c.stream(params, {});
  const texts: string[] = [];
  s.on('text', (d: string) => texts.push(d));
  const m = await s.finalMessage();
  expect(m.content).toEqual([{ type: 'text', text: 'from the backup' }]);
  expect(texts).toEqual(['from the backup']);
  expect(seen).toHaveLength(1);
  expect(backup.calls[0]).toEqual({ model: 'other/model', max_tokens: 10, messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: [{ type: 'text', text: 'a' }] }] });
  // the next round of the turn goes straight to the backup
  await c.stream(params, {}).finalMessage();
  expect(claude.calls).toHaveLength(1);
  expect(backup.calls).toHaveLength(2);
});

test('rate limits and overload fall back; other errors, and errors after the reply started, do not', async () => {
  expect(isLimitError(apiError(429, 'rate_limit_error', 'slow down'))).toBe(true);
  expect(isLimitError(apiError(529, 'overloaded_error', 'Overloaded'))).toBe(true);
  expect(isLimitError(apiError(400, 'invalid_request_error', 'Your credit balance is too low'))).toBe(true);
  expect(isLimitError(apiError(400, 'invalid_request_error', 'messages: bad'))).toBe(false);
  expect(isLimitError(apiError(401, 'authentication_error', 'invalid x-api-key'))).toBe(false);
  expect(isLimitError(new Error('network'))).toBe(false);

  const bad = fakeClient([{ error: apiError(400, 'invalid_request_error', 'messages: bad') }]);
  const backup = fakeClient([{ msg: backupReply }]);
  await expect(withBackup(bad.client, backup.client, 'k').stream(params, {}).finalMessage()).rejects.toThrow('messages: bad');
  const midway = fakeClient([{ started: true, error: apiError(529, 'overloaded_error', 'Overloaded') }]);
  const s = withBackup(midway.client, backup.client, 'k').stream(params, {});
  s.on('streamEvent', () => {});
  await expect(s.finalMessage()).rejects.toThrow('Overloaded');
  expect(backup.calls).toHaveLength(0);
});

test('the backup costs nothing; its key comes from BACKUP_AI_KEY and leaves the environment', () => {
  expect(costUsd({ input_tokens: 1_000_000, output_tokens: 0 } as any, 'claude-opus-5-5')).toBeGreaterThan(0);
  const env: NodeJS.ProcessEnv = { BACKUP_AI_KEY: ' sk-x ', BACKUP_AI_MODEL: 'other/model', BACKUP_AI_URL: 'https://backup.test' };
  expect(backupFromEnv(env)).toEqual({ apiKey: 'sk-x', model: 'other/model', baseURL: 'https://backup.test' });
  expect(env.BACKUP_AI_KEY).toBeUndefined();
  expect(costUsd({ input_tokens: 1_000_000, output_tokens: 1_000_000 } as any, 'other/model')).toBe(0);
  expect(backupFromEnv({})).toBeNull();
  expect(backupParams({ model: 'a', betas: [], messages: [] }, 'b')).toEqual({ model: 'b', messages: [] });
});

test('an unreachable backup is not used: Claude\'s refusal stands; reachability follows the probe', async () => {
  const claude = fakeClient([{ error: apiError(429, 'rate_limit_error', 'slow down') }]);
  const backup = fakeClient([{ msg: backupReply }]);
  await expect(withBackup(claude.client, backup.client, 'k', undefined, () => false).stream(params, {}).finalMessage()).rejects.toThrow('slow down');
  expect(backup.calls).toHaveLength(0);

  let answer = false;
  const changes: boolean[] = [];
  const r = backupReachability({ apiKey: 'x', model: 'k', baseURL: 'https://backup.test/' }, {
    everyMs: 3_600_000, onChange: (ok) => changes.push(ok),
    fetch: (async (url: string) => { expect(url).toBe('https://backup.test/v1/models'); if (!answer) throw new Error('timeout'); return new Response('{}', { status: 401 }); }) as any,
  });
  expect(await r.probe()).toBe(false);
  answer = true;
  expect(await r.probe()).toBe(true);
  expect(r.ok()).toBe(true);
  expect(changes).toEqual([true]);
  r.stop();
});
