// The usage card above "Learn the code": the maths, the warning from 80%, when changes come back at 100%, and the
// ring of the folded rail.
import { afterEach, describe, expect, test } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ar } from '../i18n/ar';
import { registerCatalogue, setLang } from '../i18n';
import { usageOf, USAGE_WARN } from './usage';
import { UsageCard, UsageRing } from './UsageCard';
import { billingLine } from './billingCopy';

registerCatalogue('ar', ar);
afterEach(() => setLang('en'));

// Wednesday 11 November 2026; the free changes come back on Monday 16 November
const NOW = Date.parse('2026-11-11T12:00:00Z');
const free = (left: number, total = 5) => ({ plan: 'free' as const, ok: true, usedPercent: 0, resetsAt: '', trial: false, trialEndsAt: null, freeReplies: { total, left, renewsAt: '2026-11-16T00:00:00Z' } });
const pro = (usedPercent: number, ok = true) => ({ plan: 'pro' as const, ok, usedPercent, resetsAt: '2026-12-01T00:00:00Z', trial: false, trialEndsAt: null });

describe('the numbers', () => {
  test('Free: 2 of 5 used is 40%, with the day they come back', () => {
    const u = usageOf(free(3), NOW, 'UTC')!;
    expect(u).toMatchObject({ plan: 'free', pct: 40, level: 'ok', name: 'Free plan', used: '40% used', upgrade: true });
    expect(u.line).toBe('2 of 5 free changes used this week · back Mon');
  });
  test('Free: 4 of 5 is 80%, the warning', () => {
    expect(USAGE_WARN).toBe(80);
    expect(usageOf(free(1), NOW, 'UTC')).toMatchObject({ pct: 80, level: 'warn' });
    expect(usageOf(free(2), NOW, 'UTC')).toMatchObject({ pct: 60, level: 'ok' });
  });
  test('Free at 100%: the line says when the changes come back', () => {
    const u = usageOf(free(0), NOW, 'UTC')!;
    expect(u).toMatchObject({ pct: 100, level: 'full' });
    expect(u.line).toBe('5 new free changes come on Monday, November 16.');
  });
  test('Free: odd numbers from the server are kept inside 0 to 100', () => {
    expect(usageOf(free(9), NOW, 'UTC')).toMatchObject({ pct: 0 });
    expect(usageOf(free(-2), NOW, 'UTC')).toMatchObject({ pct: 100, level: 'full' });
    expect(usageOf({ ...free(0), freeReplies: undefined }, NOW, 'UTC')).toBeNull();
    expect(usageOf(null)).toBeNull();
  });
  test('Free at 100% with a top-up: what is left of it, not a wait', () => {
    expect(usageOf({ ...free(0), topUpLeftChanges: 40 }, NOW, 'UTC')).toMatchObject({ pct: 100, level: 'ok', line: 'Top-up left: about 40 changes', upgrade: true });
    // free changes left: they go first, and the line stays theirs
    expect(usageOf({ ...free(3), topUpLeftChanges: 40 }, NOW, 'UTC')!.line).toBe('2 of 5 free changes used this week · back Mon');
  });
  test('Pro: the month\'s share and when it resets; no Get Pro', () => {
    const u = usageOf(pro(36.4), NOW, 'UTC')!;
    expect(u).toMatchObject({ plan: 'pro', pct: 36, level: 'ok', name: 'Pro plan', used: '36% used', upgrade: false });
    expect(u.line).toBe('This month’s changes · resets Dec 1');
    expect(usageOf(pro(85), NOW, 'UTC')).toMatchObject({ level: 'warn' });
  });
  test('Pro with the server\'s count: "18 of 50 changes this month · resets Dec 1", and the percent from the count', () => {
    const u = usageOf({ ...pro(35), changes: { used: 18, total: 50 } }, NOW, 'UTC')!;
    expect(u).toMatchObject({ plan: 'pro', pct: 36, level: 'ok', used: '36% used' });
    expect(u.line).toBe('18 of 50 changes this month · resets Dec 1');
    expect(usageOf({ ...pro(80), changes: { used: 40, total: 50 } }, NOW, 'UTC')).toMatchObject({ pct: 80, level: 'warn' });
    // a count off the ends is kept inside it
    expect(usageOf({ ...pro(0), changes: { used: 70, total: 50 } }, NOW, 'UTC')).toMatchObject({ pct: 100, level: 'full' });
    // Studio and the trial say the same, in their words
    expect(usageOf({ ...pro(10), plan: 'studio' as const, changes: { used: 5, total: 50 } }, NOW, 'UTC')).toMatchObject({ name: 'Studio plan', line: '5 of 50 changes this month · resets Dec 1' });
    const trial = usageOf({ ...pro(50), trial: true, trialEndsAt: '2026-11-17T00:00:00Z', changes: { used: 10, total: 20 } }, NOW, 'UTC')!;
    expect(trial.line).toBe('10 of 20 changes in the trial · ends Nov 17');
    // an older server with no count: the percent and the month, as before
    expect(usageOf(pro(36), NOW, 'UTC')!.line).toBe('This month’s changes · resets Dec 1');
  });
  test('Pro used up (the server says no): full, and when it comes back', () => {
    const u = usageOf(pro(100, false), NOW, 'UTC')!;
    expect(u).toMatchObject({ pct: 100, level: 'full' });
    expect(u.line).toBe('Changes come back on Dec 1');
    expect(usageOf(pro(40, false), NOW, 'UTC')).toMatchObject({ level: 'full' });
  });
  test('Arabic: Saudi words, Western digits', () => {
    setLang('ar');
    const u = usageOf(free(3), NOW, 'UTC')!;
    expect(u.name).toBe('الباقة المجانية');
    expect(u.line).toMatch(/2/);
    expect(u.line).not.toMatch(/[٠-٩]/);
    expect(u.used).toContain('40%');
  });
});

describe('the card and the ring', () => {
  test('40%: plan, % used, the bar, the line, Get Pro', () => {
    const html = renderToStaticMarkup(<UsageCard usage={usageOf(free(3), NOW, 'UTC')!} onUpgrade={() => {}} />);
    expect(html).toContain('Free plan');
    expect(html).toContain('40% used');
    expect(html).toContain('aria-valuenow="40"');
    expect(html).toContain('2 of 5 free changes used this week · back Mon');
    expect(html).toContain('Get Pro');
    expect(html).toContain('data-level="ok"');
  });
  test('Pro: the count on the card, no Get Pro', () => {
    const html = renderToStaticMarkup(<UsageCard usage={usageOf({ ...pro(36), changes: { used: 18, total: 50 } }, NOW, 'UTC')!} onUpgrade={() => {}} />);
    expect(html).toContain('Pro plan');
    expect(html).toContain('36% used');
    expect(html).toContain('18 of 50 changes this month · resets Dec 1');
    expect(html).not.toContain('Get Pro');
  });
  test('80% takes the warning level; Pro has no Get Pro', () => {
    expect(renderToStaticMarkup(<UsageCard usage={usageOf(free(1), NOW, 'UTC')!} onUpgrade={() => {}} />)).toContain('data-level="warn"');
    expect(renderToStaticMarkup(<UsageCard usage={usageOf(pro(50), NOW, 'UTC')!} onUpgrade={() => {}} />)).not.toContain('Get Pro');
  });
  test('the ring says the share for screen readers', () => {
    const html = renderToStaticMarkup(<UsageRing usage={usageOf(free(3), NOW, 'UTC')!} />);
    expect(html).toContain('Free plan, 40% used');
    expect(html).toContain('data-level="ok"');
  });
});

describe('the meter and the plan line name the same day for one renewal moment', () => {
  const home = process.env.TZ;
  afterEach(() => { if (home === undefined) delete process.env.TZ; else process.env.TZ = home; });
  for (const [zone, day] of [['UTC', 23], ['Asia/Riyadh', 24], ['America/Los_Angeles', 23], ['Pacific/Kiritimati', 24]] as const) {
    test(zone, () => {
      process.env.TZ = zone;
      const end = '2026-10-23T21:30:00Z'; // after midnight in Riyadh, before it in Los Angeles
      const now = Date.parse('2026-10-10T12:00:00Z');
      expect(usageOf({ ...pro(20), resetsAt: end }, now)!.line).toContain(`Oct ${day}`);
      expect(billingLine({ plan: 'pro', status: 'active', cancelAtPeriodEnd: false, periodEnd: end } as Parameters<typeof billingLine>[0], now)?.text).toContain(`October ${day}`);
    });
  }
});
