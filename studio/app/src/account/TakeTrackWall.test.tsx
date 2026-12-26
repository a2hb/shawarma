// "Take this track with you": the download wall with two offers, "It is yours" after the payment, the receipts on
// the Account page, and the right-to-use line (the Terms' own words, never a new licence).
import { afterEach, beforeAll, expect, test } from 'vitest';
import { RIGHTS_SHORT } from '@shawarma/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadLang, setLang, t } from '../i18n';
import { paidText, TakeTrackWall, termsUseHref } from './TakeTrackWall';
import { TrackYours } from './TrackYours';
import { AccountDialog } from './AccountDialog';
import termsEn from '../landing/legal/terms.en.tsx?raw';
import termsAr from '../landing/legal/terms.ar.tsx?raw';

beforeAll(() => loadLang('ar'));
afterEach(() => setLang('en'));

const noop = () => {};
const SAR = { currency: 'SAR' as const, vatIncluded: true as const, amounts: { 'pro-month': 49, 'pro-year': 490, track: 19 } as Partial<Record<string, number>> };
const wall = (o: { local?: typeof SAR | null; trialUsed?: boolean; forParts?: boolean } = {}) => renderToStaticMarkup(
  <TakeTrackWall projectId="tavern-night" priceUsd={5} local={o.local ?? null} proPrices={{ month: 12 }} trialDays={7} trialUsed={o.trialUsed}
    forParts={o.forParts} onClose={noop} onPro={noop} onOwned={noop} />);

test('the wall: "Take this track" first and chosen, then Pro with today\'s trial words, in dollars', () => {
  const html = wall();
  expect(html).toContain('Take this track with you');
  const track = html.indexOf('Take this track<');
  const pro = html.indexOf('Every track: Pro');
  expect(track).toBeGreaterThan(-1);
  expect(pro).toBeGreaterThan(track);
  expect(html).toMatch(/checked="" value="track"/);
  expect(html).toContain('$5 once');
  expect(html).toContain('7 days free, then each month');
  expect(html).toContain('$12 a month');
  expect(html).toContain('Take this track · $5');
  expect(html).toContain('every later version of it too');
  expect(html).toContain('Not now');
  expect(html).not.toMatch(/royalty/i);
  expect(html).not.toMatch(/\bsong\b/i);
});

test('one wall: taking a track does not include the parts pack, and the wall says so', () => {
  expect(wall()).toContain('It does not include the parts pack: that is part of Pro.');
});

test('opened from the parts pack (Pro only): the same wall says the pack is part of Pro beside "Take this track", Pro chosen first', () => {
  const html = wall({ forParts: true });
  expect(html).toContain('The parts pack is part of Pro. Taking this track gives its WAV and MP3, without the parts pack.');
  expect(html).toContain('Take this track<');
  expect(html).toMatch(/checked="" value="pro"/);
  setLang('ar');
  expect(wall({ forParts: true })).toContain('حزمة الأجزاء من مزايا باقة Pro');
});

test('in Saudi Arabia (the server offers riyals for the track): SAR 19 once, Pro SAR 49 a month, VAT inside', () => {
  const html = wall({ local: SAR });
  expect(html).toContain('SAR 19 once');
  expect(html).toContain('Take this track · SAR 19');
  expect(html).toContain('SAR 49');
  expect(html).not.toContain('$5');
});

test('one currency: a riyal price missing for the track, Pro or its yearly price means dollars for all of it', () => {
  for (const amounts of [{ 'pro-month': 49 }, { track: 19 }, { 'pro-month': 49, track: 19 }]) {
    const html = wall({ local: { ...SAR, amounts } });
    expect(html).toContain('$5 once');
    expect(html).not.toContain('SAR');
  }
});

test('a trial already used: Pro is offered as Pro itself, as today\'s upgrade dialog does', () => {
  expect(wall({ trialUsed: true })).toContain('Each month. Cancel any time.');
});

test('the right-to-use line is the one rule for a track paid for once, in both languages, with the link to the Terms', () => {
  expect(wall()).toContain(RIGHTS_SHORT.track.en);
  expect(wall()).toContain(`href="${termsUseHref()}"`);
  expect(termsEn).toContain('id="use-by-plan"');
  setLang('ar');
  expect(wall()).toContain(RIGHTS_SHORT.track.ar);
  expect(termsAr).toContain('id="use-by-plan"');
});

test('Arabic: the wall and "It is yours" speak Saudi Arabic and say «لحن»', () => {
  setLang('ar');
  const html = wall({ local: SAR });
  expect(html).toContain('خذ هاللحن معك');
  expect(html).toContain('19 ريال');
  expect(html).not.toContain('أغنية');
  const yours = renderToStaticMarkup(<TrackYours name="ليلة" paid="19 ريال" onClose={noop} onDownload={async () => null} />);
  expect(yours).toContain('صار لك');
  expect(yours).toContain('مدفوع · 19 ريال');
});

test('"It is yours": the track, what was paid, the right-to-use line and the two downloads, WAV first', () => {
  const html = renderToStaticMarkup(<TrackYours name="Tavern night" paid={paidText('SAR', 19)} onClose={noop} onDownload={async () => null} />);
  expect(html).toContain('It is yours');
  expect(html).toContain('Tavern night is yours to download');
  expect(html).toContain('Paid · SAR 19');
  expect(html).toContain(t('account.take.right'));
  expect(html.indexOf('Download WAV')).toBeGreaterThan(-1);
  expect(html.indexOf('Download MP3')).toBeGreaterThan(html.indexOf('Download WAV'));
});

test('paidText: riyals, dollars, and any other currency by its code', () => {
  expect(paidText('SAR', 19)).toBe('SAR 19');
  expect(paidText('USD', 5.75)).toBe('$5.75');
  expect(paidText('EUR', 5)).toBe('EUR 5');
});

test('Account: the tracks paid for, with the order and a refunded mark; none: no section', () => {
  const receipts = [
    { track: 'Tavern night', slug: 'tavern-night', currency: 'SAR', amount: 19, paidAt: '2026-11-10T10:00:00.000Z', refunded: false, orderId: 'ord_1' },
    { track: 'Night drive', slug: null, currency: 'USD', amount: 5.75, paidAt: '2026-11-09T10:00:00.000Z', refunded: true, orderId: 'ord_2' },
  ];
  const html = renderToStaticMarkup(<AccountDialog email="a@example.com" onClose={noop} receipts={receipts} />);
  expect(html).toContain('Tracks you paid for');
  expect(html).toContain('Tavern night · SAR 19');
  expect(html).toContain('Night drive · $5.75');
  expect(html).toContain('refunded');
  expect(html).toContain('Order ord_1');
  expect(renderToStaticMarkup(<AccountDialog email="a@example.com" onClose={noop} receipts={[]} />)).not.toContain('Tracks you paid for');
});
