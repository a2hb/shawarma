// Signs a webhook the way Polar does (Standard Webhooks: v1 HMAC-SHA256 over "id.timestamp.body").
// Used by the local fake Polar and by tests; the server only ever verifies (through the SDK).
import { createHmac, randomUUID } from 'node:crypto';

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** The HMAC key: the base64 part of a `whsec_` secret (Standard Webhooks), else the secret's bytes. */
export function signingKey(secret: string): Buffer {
  const rest = secret.startsWith('whsec_') ? secret.slice(6) : null;
  if (rest && BASE64.test(rest)) return Buffer.from(rest, 'base64');
  return Buffer.from(secret, 'utf8');
}

export function signWebhook(secret: string, body: string, opts: { id?: string; timestampSec?: number } = {}): Record<string, string> {
  const id = opts.id ?? `msg_${randomUUID()}`;
  const ts = Math.floor(opts.timestampSec ?? Date.now() / 1000);
  const sig = createHmac('sha256', signingKey(secret)).update(`${id}.${ts}.${body}`).digest('base64');
  return { 'webhook-id': id, 'webhook-timestamp': String(ts), 'webhook-signature': `v1,${sig}` };
}
