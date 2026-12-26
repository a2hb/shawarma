import { afterEach, describe, expect, it } from 'vitest';
import { failure, OfflineError, ServerError } from '../api';
import { RuntimeError } from '../runtime/errors';
import { registerCatalogue, setLang, t } from '../i18n';
import { ar } from '../i18n/ar';
import { appErrorText, playErrorText, serverErrorText } from './pageError';

// The page now says what happened and what to do, in plain words, in both languages; never a raw error string.
describe('the shared page\'s error words', () => {
  afterEach(() => setLang('en'));
  it('a refusal with no code of its own (the origin guard) is plain words, never the raw text', () => {
    const e = new ServerError('forbidden origin', 403);
    expect(serverErrorText(e)).toBe(t('chat.trackPage.err.refused'));
    expect(serverErrorText(e)).not.toContain('forbidden');
  });
  it('too many tries, a server fault, an unknown error, offline: plain words', () => {
    expect(serverErrorText(new ServerError('Too Many Requests', 429))).toBe(t('chat.trackPage.err.tooMany'));
    expect(serverErrorText(new ServerError('Internal Server Error', 500))).toBe(t('chat.trackPage.err.generic'));
    expect(serverErrorText(new TypeError('Failed to fetch'))).toBe(t('chat.trackPage.offline'));
    expect(serverErrorText(new OfflineError())).toBe(t('chat.trackPage.offline'));
    expect(serverErrorText('boom')).toBe(t('chat.trackPage.err.generic'));
  });
  it('the server\'s own sentences (an error with a code: written for people, in the page\'s language) are kept', () => {
    expect(serverErrorText(new ServerError('Your track is still being changed.', 409, 'busy'))).toBe('Your track is still being changed.');
    expect(serverErrorText(new ServerError('That is enough versions sent back for today. Try again tomorrow.', 429, 'send_limit'))).toBe('That is enough versions sent back for today. Try again tomorrow.');
  });
  it('a play that fails: the runtime\'s own sentences stay, an engine error becomes plain words', () => {
    expect(playErrorText(new RuntimeError({ message: 'The track is still loading its sounds. Try again in a moment.' }))).toBe('The track is still loading its sounds. Try again in a moment.');
    expect(playErrorText(new RuntimeError({ message: 'ReferenceError: foo is not defined' }))).toBe(t('chat.trackPage.err.play'));
    expect(playErrorText(new Error('Channel count cannot be 0'))).toBe(t('chat.trackPage.err.play'));
  });
  it('Arabic: the same, in Saudi Arabic', () => {
    registerCatalogue('ar', ar);
    setLang('ar');
    expect(serverErrorText(new ServerError('forbidden origin', 403))).toBe(ar['chat.trackPage.err.refused']);
    expect(serverErrorText(new ServerError('forbidden origin', 403))).toMatch(/[؀-ۿ]/);
    expect(playErrorText(new RuntimeError({ message: 'اللحن لسّا يحمّل أصواته. جرّب بعد شوي.' }))).toBe('اللحن لسّا يحمّل أصواته. جرّب بعد شوي.');
    expect(playErrorText(new Error('x is not defined'))).toBe(ar['chat.trackPage.err.play']);
  });
});

describe('the first-run screen\'s error line (AskFirst, the someone card)', () => {
  it('a sentence the app wrote stays; a server or network fault becomes plain words', async () => {
    const { appErrorText } = await import('./pageError');
    expect(appErrorText(new Error('Could not make the track: That did not go through. Load the page again and try once more.'))).toBe('Could not make the track: That did not go through. Load the page again and try once more.');
    expect(appErrorText(new ServerError('forbidden origin', 403))).toBe(t('chat.trackPage.err.refused'));
    expect(appErrorText(new ServerError('You have 3 tracks on Free.', 402, 'project_limit'))).toBe('You have 3 tracks on Free.');
    expect(appErrorText(new TypeError('Load failed'))).toBe(t('chat.trackPage.offline'));
    expect(appErrorText('boom')).toBe(t('chat.trackPage.err.generic'));
  });
  it('a server answer with a code is shown as written, through the app\'s own error reader, English and Arabic', async () => {
    const answer = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const comp = await failure(answer(404, { error: 'Your Pro is complimentary, so there is no billing to manage.', code: 'comp' }));
    expect(appErrorText(comp)).toBe('Your Pro is complimentary, so there is no billing to manage.');
    const studio = await failure(answer(409, { error: "You're already on Studio. Use Manage billing to change your plan.", code: 'billing.onStudio' }));
    expect(appErrorText(studio)).toBe("You're already on Studio. Use Manage billing to change your plan.");
    expect(serverErrorText(studio)).toBe("You're already on Studio. Use Manage billing to change your plan.");
    const arabic = await failure(answer(404, { error: 'اشتراكك في Pro هدية، فما فيه دفع تحتاج تديره.', code: 'billing.comp' }));
    expect(appErrorText(arabic)).toBe('اشتراكك في Pro هدية، فما فيه دفع تحتاج تديره.');
    // the same answer with no code (a guard, a validation name) is never shown raw
    expect(appErrorText(await failure(answer(400, { error: 'invalid analysis body' })))).toBe(t('chat.trackPage.err.generic'));
  });
});
