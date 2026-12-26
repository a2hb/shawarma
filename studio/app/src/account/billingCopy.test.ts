import { afterEach, describe, expect, test, vi } from 'vitest';
import type { BillingStatus } from './billingApi';
import { billingLine, freeLimitCard, freeRenewal, freeRepliesLine, freeStartLine, nextFreeWeek, testAsk, testBanner, thinkDeeperHint, topUpLeftLine, watchRenewal } from './billingCopy';
import { loadLang, setLang } from '../i18n';
import { upgradeAction } from './UpgradeDialog';

const base: BillingStatus = {
  plan: 'pro', status: 'active', ok: true, usedPercent: 0, resetsAt: '2026-11-01T00:00:00Z', trial: false, trialEndsAt: null,
  trialDays: 7, canUpgrade: false, cancelAtPeriodEnd: false, periodEnd: '2026-10-23T12:00:00Z', interval: 'month', paymentIssue: null, paymentGraceEndsAt: null,
  prices: { month: 12, year: 120, currency: 'USD' },
};
const now = Date.parse('2026-10-16T12:00:00Z');

test('a failed payment is an alert banner with Update card, in and after the grace period', () => {
  expect(billingLine({ ...base, status: 'past_due', paymentIssue: 'past_due', paymentGraceEndsAt: '2026-10-30T12:00:00Z' }, now))
    .toEqual({ text: 'Payment failed. Update your card by October 30 to keep Pro.', banner: true, action: 'Update card', tone: 'alert' });
  expect(billingLine({ ...base, plan: 'free', status: 'past_due', paymentIssue: null, paymentGraceEndsAt: null }, now)?.text)
    .toBe('Payment failed, so Pro is paused. Update your card to get it back.');
});

test('trial: the day it ends and what will be charged; a banner only in the last two days', () => {
  const trial = { ...base, status: 'trialing', trial: true, trialEndsAt: '2026-10-23T12:00:00Z' };
  expect(billingLine(trial, now)).toMatchObject({ text: "Trial ends October 23; you'll be charged $12.", banner: false });
  expect(billingLine({ ...trial, interval: 'year' as const }, now)?.text).toBe("Trial ends October 23; you'll be charged $120.");
  expect(billingLine(trial, Date.parse('2026-10-22T00:00:00Z'))?.banner).toBe(true);
  expect(billingLine({ ...trial, cancelAtPeriodEnd: true }, now)?.text).toBe("Trial ends October 23. It's cancelled, so you won't be charged.");
});

test('paid Pro: renews for the price, or ends when cancelled; Free says nothing', () => {
  expect(billingLine(base, now)?.text).toBe('Renews October 23 for $12.');
  expect(billingLine({ ...base, cancelAtPeriodEnd: true }, now)?.text).toBe("Pro ends October 23. It's cancelled, so you won't be charged again.");
  expect(billingLine({ ...base, plan: 'free', status: 'none', periodEnd: null }, now)).toBeNull();
});

test("Free: how many of this week's free changes are left, from the server's numbers; the counter also says 0", () => {
  const free = { ...base, plan: 'free' as const, status: 'none', canUpgrade: true, periodEnd: null };
  expect(freeRepliesLine({ ...free, freeReplies: { total: 5, left: 5 } })).toBe('5 of 5 free changes left this week.');
  expect(freeRepliesLine({ ...free, freeReplies: { total: 5, left: 3 } })).toBe('3 of 5 free changes left this week.');
  expect(freeRepliesLine({ ...free, freeReplies: { total: 5, left: 1 } })).toBe('1 of 5 free changes left this week.');
  expect(freeRepliesLine({ ...free, freeReplies: { total: 5, left: 0 } })).toBe('0 of 5 free changes left this week.');
  // the first screen: all of them left reads as a plain sentence, fewer as the counter
  expect(freeStartLine({ ...free, freeReplies: { total: 5, left: 5 } })).toBe('You have 5 free changes this week.');
  expect(freeStartLine({ ...free, freeReplies: { total: 5, left: 2 } })).toBe('2 of 5 free changes left this week.');
  // Pro, and servers from before the free replies, say nothing
  for (const f of [freeRepliesLine, freeStartLine]) { expect(f(base)).toBeNull(); expect(f(free)).toBeNull(); expect(f(null)).toBeNull(); }
});

describe('the card once the week\'s free changes are used', () => {
  const free = { ...base, plan: 'free' as const, status: 'none', canUpgrade: true, periodEnd: null };
  const used = { ...free, freeReplies: { total: 5, left: 0, renewsAt: '2026-11-16T00:00:00.000Z' } };
  const at = Date.parse('2026-11-12T10:00:00Z');
  afterEach(() => setLang('en'));

  test('says the track is saved and the real day and date the next 5 come', () => {
    expect(freeLimitCard(used, at, 'UTC')).toEqual({
      used: "You've used your 5 free changes for this week.", saved: 'Your track is saved.', next: '5 new free changes come on Monday, November 16.',
    });
    // only at the limit, only on Free
    expect(freeLimitCard({ ...free, freeReplies: { total: 5, left: 1, renewsAt: used.freeReplies.renewsAt } }, at)).toBeNull();
    expect(freeLimitCard(base, at)).toBeNull();
    expect(freeLimitCard(null, at)).toBeNull();
  });

  test("the date is the person's own local day: Monday 00:00 UTC is still Sunday in Los Angeles, and Monday in Riyadh and Tokyo", () => {
    expect(freeLimitCard(used, at, 'America/Los_Angeles')?.next).toBe('5 new free changes come on Sunday, November 15.');
    expect(freeLimitCard(used, at, 'Asia/Riyadh')?.next).toBe('5 new free changes come on Monday, November 16.');
    expect(freeLimitCard(used, at, 'Asia/Tokyo')?.next).toBe('5 new free changes come on Monday, November 16.');
  });

  test('in Arabic, with the Arabic day and month and Western digits', async () => {
    await loadLang('ar');
    setLang('ar');
    expect(freeLimitCard(used, at, 'Asia/Riyadh')).toEqual({
      used: 'استخدمت تعديلاتك المجانية الـ 5 لهالأسبوع.', saved: 'لحنك محفوظ.', next: 'تجيك 5 تعديلات مجانية جديدة يوم الاثنين 16 نوفمبر.',
    });
    expect(freeRepliesLine(used)).toBe('باقي لك 0 من 5 تعديلات مجانية هالأسبوع.');
    expect(freeStartLine({ ...free, freeReplies: { total: 5, left: 5 } })).toBe('عندك 5 تعديلات مجانية هالأسبوع.');
  });

  test('a server from before the weekly renewal sends no time: the next Monday 00:00 UTC is worked out here', () => {
    expect(freeRenewal({}, at).toISOString()).toBe('2026-11-16T00:00:00.000Z');
    expect(freeRenewal({ renewsAt: 'nonsense' }, at).toISOString()).toBe('2026-11-16T00:00:00.000Z');
    expect(freeRenewal({ renewsAt: '2026-11-23T00:00:00.000Z' }, at).toISOString()).toBe('2026-11-23T00:00:00.000Z');
    // the edges, as the server counts them (billing/plans.ts freeWeekOf)
    expect(nextFreeWeek(Date.parse('2026-11-15T23:59:59Z')).toISOString()).toBe('2026-11-16T00:00:00.000Z');
    expect(nextFreeWeek(Date.parse('2026-11-16T00:00:00Z')).toISOString()).toBe('2026-11-23T00:00:00.000Z');
    expect(nextFreeWeek(Date.parse('2026-12-30T12:00:00Z')).toISOString()).toBe('2027-01-04T00:00:00.000Z');
    expect(freeLimitCard({ ...free, freeReplies: { total: 5, left: 0 } }, at, 'UTC')?.next).toBe('5 new free changes come on Monday, November 16.');
  });
});

test('Careful mode locked: on Free it waits for the trial, or for Pro once the trial was had; on the trial, for paid Pro', () => {
  expect(thinkDeeperHint(true)).toBe('Careful mode takes longer and handles bigger changes. It comes with paid Pro, after the free trial.');
  expect(thinkDeeperHint(true, true)).toBe('Careful mode takes longer and handles bigger changes. It comes with Pro.');
  expect(thinkDeeperHint(false, true)).toBe('Careful mode takes longer and handles bigger changes. It starts when your trial becomes paid Pro.');
});

test('the upgrade button offers the trial, or Pro plainly to someone who has had it', () => {
  expect(upgradeAction(7)).toBe('Start 7-day free trial');
  expect(upgradeAction(7, true)).toBe('Upgrade to Pro');
});

test('comped Pro shows a note with its end date in its last 7 days (a banner, no button), and nothing before', () => {
  const comp = { ...base, status: 'none', comp: true, periodEnd: null, interval: null, compEndsAt: '2026-10-21T23:59:59Z' };
  expect(billingLine(comp, now)).toEqual({ text: 'Your free Pro ends October 21. After that, your account goes back to Free and keeps your tracks.', banner: true, tone: 'info' });
  expect(billingLine({ ...comp, compEndsAt: '2026-11-30T23:59:59Z' }, now)).toBeNull();
  expect(billingLine({ ...comp, compEndsAt: null }, now)).toBeNull();
});

// Review A1: a page whose clock runs ahead reached "Monday" before the server did, asked once, got the same week
// back, and never asked again: its free changes stayed at 0 until a reload.
describe('watching for the new week (watchRenewal)', () => {
  const MONDAY = Date.parse('2026-11-16T00:00:00Z');
  afterEach(() => { vi.useRealTimers(); });
  test('a page left open asks the server once the week has turned', () => {
    vi.useFakeTimers();
    vi.setSystemTime(MONDAY - 60 * 60_000);
    const asked: number[] = [];
    const stop = watchRenewal(MONDAY, () => asked.push(Date.now()));
    vi.advanceTimersByTime(59 * 60_000);
    expect(asked).toEqual([]);
    vi.advanceTimersByTime(61_000);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toBeGreaterThanOrEqual(MONDAY);
    stop();
  });
  test('a clock that runs ahead: the server still says the old week, so the page asks again and again (less and less often) until the week really turns', () => {
    vi.useFakeTimers();
    // the page thinks Monday has come; for the server it is 20 minutes away
    vi.setSystemTime(MONDAY - 5_000);
    const asked: number[] = [];
    const stop = watchRenewal(MONDAY, () => asked.push(Date.now()));
    vi.advanceTimersByTime(10_000);
    expect(asked).toHaveLength(1);
    // the answer did not move the renewal time (the same watch goes on): it asks again within two minutes
    vi.advanceTimersByTime(2 * 60_000);
    expect(asked.length).toBeGreaterThanOrEqual(2);
    vi.advanceTimersByTime(20 * 60_000);
    const soFar = asked.length;
    expect(soFar).toBeGreaterThanOrEqual(4);
    // never a storm: the gaps grow, and stay at 15 minutes
    const gaps = asked.slice(1).map((t, i) => t - asked[i]);
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]).toBeGreaterThanOrEqual(gaps[i - 1]);
    vi.advanceTimersByTime(6 * 60 * 60_000);
    const later = asked.slice(soFar);
    expect(later.length).toBeLessThanOrEqual(6 * 4 + 1);
    expect(later.length).toBeGreaterThanOrEqual(6 * 4 - 2);
    // the week turned for the server too: the app starts a new watch for the next Monday, and this one stops
    stop();
    const n = asked.length;
    vi.advanceTimersByTime(60 * 60_000);
    expect(asked).toHaveLength(n);
  });
  test('the page comes back on screen after the renewal time: it asks at once (a hidden page\'s timers do not run on time)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(MONDAY + 5 * 60_000);
    const asked: number[] = [];
    const w = watchRenewal(MONDAY, () => asked.push(Date.now()));
    w.seen();
    expect(asked).toHaveLength(1);
    w();
  });
});

describe('a named test: free Pro with an end date', () => {
  afterEach(() => setLang('en'));
  // the end of the owner's day in Riyadh, Monday, November 30
  const endsAt = '2026-11-30T20:59:59.999Z';
  const member: BillingStatus = { ...base, status: 'none', comp: true, compEndsAt: endsAt, periodEnd: null, interval: null, test: { name: 'Game night test', endsAt, ask: false, freeChanges: 5 } };
  const day1 = Date.parse('2026-11-16T09:00:00Z');

  test('the banner from day 1: the name, the end date in the local date, the price after it; the old 7-day note stays out', () => {
    expect(testBanner(member, 'Asia/Riyadh')).toEqual({
      name: 'Game night test',
      text: 'Your free Pro test ends on Monday, November 30. After that, Pro is $12 a month, only if you choose it. Your tracks stay.',
    });
    // the same moment is Tuesday, December 1 in Tokyo
    expect(testBanner(member, 'Asia/Tokyo')?.text).toContain('ends on Tuesday, December 1.');
    expect(testBanner(member, 'America/Los_Angeles')?.text).toContain('ends on Monday, November 30.');
    expect(billingLine(member, day1)).toBeNull();
    expect(billingLine(member, Date.parse('2026-11-28T09:00:00Z'))).toBeNull();
    // a plain grant keeps its own note in the last 7 days, and has no test banner
    const plain = { ...member, test: undefined };
    expect(testBanner(plain)).toBeNull();
    expect(billingLine(plain, Date.parse('2026-11-28T09:00:00Z'))?.banner).toBe(true);
  });

  test('the price is the price helper\'s: riyals with VAT inside where the server offers them, never a number written here', () => {
    const local = { currency: 'SAR' as const, vatIncluded: true as const, amounts: { 'pro-month': 49 } };
    expect(testBanner({ ...member, local }, 'Asia/Riyadh')?.text).toContain('After that, Pro is SAR 49 a month, only if you choose it.');
    expect(testBanner({ ...member, prices: { month: 15, year: 150, currency: 'USD' } }, 'Asia/Riyadh')?.text).toContain('Pro is $15 a month');
    const ask = testAsk({ ...member, local, test: { ...member.test!, ask: true } }, Date.parse('2026-11-30T09:00:00Z'), 'Asia/Riyadh')!;
    expect(ask.body).toContain('Keep Pro for SAR 49 a month, VAT included.');
    expect(ask).toMatchObject({ keep: 'Keep Pro, SAR 49 a month', currency: 'SAR' });
  });

  test('the ask on the end day: keep Pro or go back to Free, and what happens with no action', () => {
    const asked = { ...member, test: { ...member.test!, ask: true } };
    expect(testBanner(asked)).toBeNull();   // the card takes the banner's place
    expect(testAsk(asked, Date.parse('2026-11-30T09:00:00Z'), 'Asia/Riyadh')).toEqual({
      lead: 'Your free Pro test ends today, Monday, November 30.',
      body: 'Keep Pro for $12 a month. Pay with a card, or with Apple Pay in Safari on an iPhone, iPad or Mac. If you do nothing, you pay nothing: your account goes back to Free, with 5 free changes a week. Your tracks stay.',
      keep: 'Keep Pro, $12 a month', back: 'Go back to Free', later: 'Later', currency: 'USD', plan: 'pro',
    });
    // the 24 hours before the end start on the day before, by the calendar: the card names the day, not "today"
    expect(testAsk(asked, Date.parse('2026-11-29T21:30:00Z'), 'America/Los_Angeles')?.lead).toBe('Your free Pro test ends on Monday, November 30.');
    // after the end (3 more days): Free already
    const after = testAsk({ ...asked, plan: 'free', comp: false }, Date.parse('2026-12-02T09:00:00Z'), 'Asia/Riyadh')!;
    expect(after.lead).toBe('Your free Pro test ended on Monday, November 30.');
    expect(after.body).toContain('your account is on Free now, with 5 free changes a week. Your tracks stay.');
    // never for anyone the server does not ask
    expect(testAsk(member, day1)).toBeNull();
    expect(testAsk(base, day1)).toBeNull();
    expect(testAsk(null, day1)).toBeNull();
    expect(testBanner({ ...member, plan: 'free', comp: false })).toBeNull();
  });

  test('a test that gives Studio: the banner, the card and its checkout name Studio and its price, never Pro', async () => {
    const studio: BillingStatus = { ...member, plan: 'studio', planPrices: { pro: { month: 12, year: 120, currency: 'USD' }, studio: { month: 29, year: 290, currency: 'USD' } }, test: { ...member.test!, plan: 'studio' } };
    expect(testBanner(studio, 'Asia/Riyadh')?.text).toBe('Your free Studio test ends on Monday, November 30. After that, Studio is $29 a month, only if you choose it. Your tracks stay.');
    const ask = testAsk({ ...studio, test: { ...studio.test!, ask: true } }, Date.parse('2026-11-30T09:00:00Z'), 'Asia/Riyadh')!;
    expect(ask).toMatchObject({ lead: 'Your free Studio test ends today, Monday, November 30.', keep: 'Keep Studio, $29 a month', plan: 'studio' });
    expect(ask.body).toContain('Keep Studio for $29 a month.');
    expect(`${ask.lead}${ask.body}${ask.keep}`).not.toMatch(/\bPro\b/);
    // riyals where the server offers Studio's riyal price
    const local = { currency: 'SAR' as const, vatIncluded: true as const, amounts: { 'studio-month': 119 } };
    expect(testAsk({ ...studio, local, test: { ...studio.test!, ask: true } }, Date.parse('2026-11-30T09:00:00Z'), 'Asia/Riyadh')).toMatchObject({ keep: 'Keep Studio, SAR 119 a month', currency: 'SAR' });
    // a Pro test's card checks out Pro
    expect(testAsk({ ...member, test: { ...member.test!, ask: true } }, Date.parse('2026-11-30T09:00:00Z'), 'Asia/Riyadh')?.plan).toBe('pro');
    await loadLang('ar');
    setLang('ar');
    expect(testBanner(studio, 'Asia/Riyadh')?.text).toBe('تجربة Studio المجانية تخلص يوم الاثنين 30 نوفمبر. بعدها باقة Studio بـ$29 بالشهر، وبس إذا اخترتها. وألحانك تبقى معك.');
    expect(testAsk({ ...studio, test: { ...studio.test!, ask: true } }, Date.parse('2026-11-30T09:00:00Z'), 'Asia/Riyadh')?.keep).toBe('كمّل على Studio بـ$29 بالشهر');
  });

  test('in Arabic: the Arabic day, the price, no banned word', async () => {
    await loadLang('ar');
    setLang('ar');
    expect(testBanner(member, 'Asia/Riyadh')?.text).toBe('تجربة Pro المجانية تخلص يوم الاثنين 30 نوفمبر. بعدها باقة Pro بـ$12 بالشهر، وبس إذا اخترتها. وألحانك تبقى معك.');
    const ask = testAsk({ ...member, test: { ...member.test!, ask: true } }, Date.parse('2026-11-30T09:00:00Z'), 'Asia/Riyadh')!;
    expect(ask.lead).toBe('تجربة Pro المجانية تخلص اليوم، الاثنين 30 نوفمبر.');
    expect(ask.body).toContain('ولك 5 تعديلات مجانية كل أسبوع');
    expect(ask.keep).toBe('كمّل على Pro بـ$12 بالشهر');
    expect(ask.back).toBe('ارجع للمجاني');
    expect(`${ask.lead}${ask.body}`).not.toMatch(/أغنية|أغاني/);
  });
});

test('top-up credit is said in changes, on every plan; nothing with none left or from an older server', () => {
  expect(topUpLeftLine({ topUpLeftChanges: 40 })).toBe('Top-up left: about 40 changes');
  expect(topUpLeftLine({ topUpLeftChanges: 0 })).toBeNull();
  expect(topUpLeftLine({})).toBeNull();
  expect(topUpLeftLine(null)).toBeNull();
});
