// The rights certificate in the app: its addresses, the page's sheet, and Downloads' card in each state.
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, test } from 'vitest';
import { registerCatalogue, setLang } from '../i18n';
import { ar } from '../i18n/ar';
import { certificateIdOf, isCertificatePath, type CertificateCardView } from './api';
import { CertificateCardBody } from './CertificateCard';
import { CertificatePage } from './CertificatePage';

registerCatalogue('ar', ar);
afterEach(() => setLang('en'));
const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const cert = { id: 'SH-ABCD-EFGH-JKMN', track: 'Tavern', version: 3, date: '2026-12-23', tier: 'pro' as const, terms: '2026-12-23', credits: [], maker: null, showName: false };
const card = (v: CertificateCardView) => text(renderToStaticMarkup(<CertificateCardBody view={v} error="" busy={false} onGet={() => {}} onShowName={() => {}} />));

test('the page\'s addresses', () => {
  expect(['/certificate', '/certificate/', '/certificate/SH-ABCD-EFGH-JKMN'].map(isCertificatePath)).toEqual([true, true, true]);
  expect(['/certificates', '/certificate/a/b', '/x/certificate'].map(isCertificatePath)).toEqual([false, false, false]);
  expect([certificateIdOf('/certificate'), certificateIdOf('/certificate/SH-1')]).toEqual([null, 'SH-1']);
});

test('the page with no number is a box; with one that cannot be a number it says so and shows the box', () => {
  expect(renderToStaticMarkup(<CertificatePage id={null} />)).toMatch(/<label for="cert-id"[^>]*>The number<.*<input id="cert-id"/);
  expect(text(renderToStaticMarkup(<CertificatePage id="nothing" />))).toContain('There is no certificate with this number.');
});

test('the card: get one, then its number and page; an older one can be renewed; Arabic too', () => {
  expect(card({ certificate: null, current: false })).toMatch(/Get the certificate$/);
  const has = card({ certificate: cert, current: true });
  expect(has).toMatch(/SH-ABCD-EFGH-JKMN.*Show my public name on it.*Open its page Save as text$/);
  expect(has).not.toContain('Get a new one');
  expect(card({ certificate: cert, current: false })).toMatch(/Get a new one.*earlier version/);
  setLang('ar');
  expect(card({ certificate: null, current: false })).toContain('خذ الشهادة');
});
