import Anthropic from '@anthropic-ai/sdk';
import { anthropicStreamClient, type StreamClient } from './agent';

/**
 * An Anthropic client built only from the key stored via Settings. apiKey/authToken/baseURL are
 * passed explicitly so the SDK never falls back to ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or
 * ANTHROPIC_BASE_URL from the environment.
 */
export function anthropicFor(apiKey: string): Anthropic {
  return new Anthropic({ apiKey, authToken: null, baseURL: 'https://api.anthropic.com' });
}

export const streamClientFor = (apiKey: string): StreamClient => anthropicStreamClient(anthropicFor(apiKey));

/** The key was refused by the API (bad/revoked key, no permission); the message is the API's. */
export class KeyRejectedError extends Error {}

/** Cheapest authenticated call: list one model. Throws KeyRejectedError on a 4xx, a plain Error otherwise. */
export async function verifyAnthropicKey(apiKey: string, client: Pick<Anthropic, 'models'> = anthropicFor(apiKey)): Promise<void> {
  try {
    await client.models.list({ limit: 1 });
  } catch (e) {
    if (e instanceof Anthropic.APIError && e.status !== undefined && e.status >= 400 && e.status < 500) {
      const apiMessage = (e.error as { error?: { message?: unknown } } | undefined)?.error?.message;
      throw new KeyRejectedError(typeof apiMessage === 'string' && apiMessage ? apiMessage : e.message);
    }
    throw new Error(`could not reach the Anthropic API to check the key: ${(e as Error).message}`, { cause: e });
  }
}

/** Removes env credentials at startup so nothing in this process tree (incl. the sandbox) can see them. */
export function scrubEnvCredentials(env: NodeJS.ProcessEnv = process.env): void {
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
}
