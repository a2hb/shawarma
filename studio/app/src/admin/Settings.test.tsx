// The Settings page (Admin, Settings): its tab in the admin view, the cards and rows of each tab, the "from env" hint,
// a number riding on its switch's row, the owner on the Team tab, what counts as a change, and the vault line.
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { groupOf, PAGE_NAMES, parseAdminPath } from './adminRoute';
import { Settings } from './Settings';
import { changesOf, dayOf, groupsOf, type SettingRow, type SettingsReport } from './settingsApi';

const row = (r: Partial<SettingRow> & Pick<SettingRow, 'key' | 'type' | 'tab' | 'group' | 'value'>): SettingRow =>
  ({ label: r.key, description: `About ${r.key}.`, env: null, from: 'default', default: r.value, ...r });
const REPORT: SettingsReport = {
  tabs: ['features', 'budgets', 'messages', 'team'], owner: 'owner@example.com', saving: true,
  settings: [
    row({ key: 'priceSar', type: 'bool', tab: 'features', group: 'Money and pages', value: true, from: 'env', env: 'SHAWARMA_PRICE_SAR', label: 'Prices in riyals' }),
    row({ key: 'dailyTrack', type: 'bool', tab: 'features', group: 'Automations', value: false, label: 'Daily track' }),
    row({ key: 'dailyTrackPerDay', type: 'number', tab: 'features', group: 'Automations', value: 2, unit: 'per_day', integer: true, min: 1, max: 5, pairedWith: 'dailyTrack' }),
    row({ key: 'machinesMonthUsd', type: 'number', tab: 'features', group: 'Automations', value: 50, unit: 'usd', min: 0, max: 500, label: 'Monthly cap, all automations' }),
    row({ key: 'compDailyCapUsd', type: 'number', tab: 'budgets', group: 'AI money a day', value: 2, unit: 'usd', min: 0, max: 500 }),
    row({ key: 'comebackMailSince', type: 'date', tab: 'messages', group: 'Email', value: '2026-11-11T00:00:00.000Z', nullable: false }),
    row({ key: 'comebackMailResumeAfter', type: 'date', tab: 'messages', group: 'Email', value: null, nullable: true }),
    row({ key: 'adminEmails', type: 'emails', tab: 'team', group: 'Team', value: ['boss@example.com'], from: 'env', env: 'SHAWARMA_ADMIN_EMAILS', label: 'Admins' }),
    row({ key: 'houseEmails', type: 'emails', tab: 'team', group: 'Team', value: [], label: 'Our own accounts' }),
  ],
};
const draw = (tab: SettingsReport['tabs'][number]) => renderToStaticMarkup(<Settings onError={() => {}} initial={REPORT} initialTab={tab} />);

test('a page of its own in the admin sidebar, at /admin/settings', () => {
  expect(parseAdminPath('/admin/settings')).toEqual({ page: 'settings', userId: null });
  expect(PAGE_NAMES.settings).toBe('Settings');
  expect(groupOf('settings')).toBeTruthy();
});

test('Features: the four tabs, a card per group, a switch per on/off, the number a day on its switch\'s row, and "from env"', () => {
  const html = draw('features');
  for (const t of ['Features', 'Budgets', 'Messages', 'Team']) expect(html).toContain(`>${t}<`);
  expect(html).toContain('aria-selected="true"');
  expect(html).toMatch(/<h3>Money and pages<\/h3>[\s\S]*<h3>Automations<\/h3>/);
  expect(html).toContain('details in Automations');
  expect((html.match(/role="switch"/g) ?? []).length).toBe(2);
  // the riyal switch is on and its value still comes from the environment
  expect(html).toMatch(/id="setting-priceSar"[^>]*checked/);
  expect(html).toContain('title="Now set by SHAWARMA_PRICE_SAR on the server. Tap to keep this value here, then Save changes."');
  expect((html.match(/>from env</g) ?? []).length).toBe(1);
  // two values still come from the environment (one on another tab): one tap keeps them all here
  expect(html).toContain('2 values still come from the server’s settings file.');
  expect(html).toMatch(/<button type="button" class="aset-keep">Keep them all here<\/button>/);
  // the daily track: its number a day sits on the switch's row, not as a row of its own
  expect(html).toMatch(/Daily track<\/label>[\s\S]*value="2"[\s\S]*a day[\s\S]*id="setting-dailyTrack"/);
  expect(html).not.toContain('id="setting-dailyTrackPerDay"');
  expect(html).toMatch(/\$<\/span><input id="setting-machinesMonthUsd"[^>]*value="50"/);
  // nothing changed yet: Save waits
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Save changes<\/button>/);
  expect(html).toContain('Keys and passwords (payments, email, AI) stay in the secrets vault and are never shown here.');
  expect(html).not.toContain('compDailyCapUsd');
});

test('Messages: the days as date fields (UTC day), empty where there is no date', () => {
  const html = draw('messages');
  expect(html).toMatch(/id="setting-comebackMailSince"[^>]*type="date"[^>]*value="2026-11-11"/);
  expect(html).toMatch(/id="setting-comebackMailResumeAfter"[^>]*value=""/);
});

test('Team: the owner first (never removed here), then the lists with Remove and Add', () => {
  const html = draw('team');
  expect(html).toMatch(/Owner[\s\S]*owner@example\.com[\s\S]*Admins/);
  expect(html).toContain('aria-label="Remove boss@example.com"');
  expect(html).not.toContain('aria-label="Remove owner@example.com"');
  expect(html).toContain('Nobody yet.');
  expect(html).toContain('>Add<');
});

test('the cards of a tab, and what counts as a change', () => {
  expect(groupsOf(REPORT.settings, 'features').map((g) => [g.group, g.rows.map((r) => r.key)])).toEqual([
    ['Money and pages', ['priceSar']], ['Automations', ['dailyTrack', 'machinesMonthUsd']],
  ]);
  expect(dayOf('2026-11-11T00:00:00.000Z')).toBe('2026-11-11');
  expect(dayOf(null)).toBe('');
  expect(changesOf(REPORT.settings, { dailyTrack: true, comebackMailSince: '2026-11-11', comebackMailResumeAfter: '', houseEmails: [] }))
    .toEqual({ dailyTrack: true });
  // a value still "from env", kept here as it is: saved, so its line can leave the server's file
  expect(changesOf(REPORT.settings, { priceSar: true, adminEmails: ['boss@example.com'] })).toEqual({ priceSar: true, adminEmails: ['boss@example.com'] });
  expect(changesOf(REPORT.settings, { comebackMailSince: '2026-12-01', houseEmails: ['t@x.io'], gone: 1 })).toEqual({ comebackMailSince: '2026-12-01', houseEmails: ['t@x.io'] });
});
