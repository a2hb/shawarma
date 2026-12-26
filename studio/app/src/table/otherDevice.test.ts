import { afterEach, describe, expect, it } from 'vitest';
import { ServerError } from '../api';
import { registerCatalogue, setLang } from '../i18n';
import { ar } from '../i18n/ar';
import { linkFailedText } from './OtherDevice';

// "Open on another device": a link that could not be made says why in plain words, never the server's bare text
describe('the board link\'s error line', () => {
  afterEach(() => setLang('en'));
  it('a bare refusal is plain words; the server\'s own sentence (with a code) is kept', () => {
    expect(linkFailedText(new ServerError('forbidden origin', 403))).toBe('Could not make the link. That did not go through. Load the page again and try once more.');
    expect(linkFailedText(new ServerError('You can share 20 new tracks a day. Try again tomorrow.', 429, 'share_limit'))).toBe('Could not make the link. You can share 20 new tracks a day. Try again tomorrow.');
    expect(linkFailedText(new TypeError('Load failed'))).not.toContain('Load failed');
  });
  it('Arabic', () => {
    registerCatalogue('ar', ar);
    setLang('ar');
    const w = linkFailedText(new ServerError('forbidden origin', 403));
    expect(w).not.toContain('forbidden');
    expect(w).toContain(ar['chat.trackPage.err.refused'] as string);
    expect(w.startsWith('ما قدرنا نسوّي الرابط.')).toBe(true);
  });
});
