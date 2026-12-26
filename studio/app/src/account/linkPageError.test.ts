import { describe, expect, it } from 'vitest';
import { postLink } from './LinkPage';
import { t } from '../i18n';

const err = (a: Awaited<ReturnType<typeof postLink>>) => ('error' in a ? a.error : '');
const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;

// the sign-in link's page is public: a refusal with no code of its own is plain words, never the server's bare text
describe('the sign-in link page\'s error line', () => {
  it('a bare refusal is plain words; the server\'s own sentence (with a code) stays', async () => {
    expect(err(await postLink('/auth/link/peek', {}, answer(403, { error: 'forbidden origin' })))).toBe(t('chat.trackPage.err.refused'));
    expect(err(await postLink('/auth/link/peek', {}, answer(410, { error: 'This link was used already.', code: 'used' })))).toBe('This link was used already.');
  });
});
