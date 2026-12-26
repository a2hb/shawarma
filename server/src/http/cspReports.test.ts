// The Trusted Types watch (audit F11): the app's pages report, never block; the reports land in the log, trimmed.
import { Hono } from 'hono';
import { expect, test } from 'vitest';
import { CSP_REPORT_PATH, parseCspReports, registerCspReports } from './cspReports';
import { pageSecurityHeaders } from './securityHeaders';
import { setLogger, type Logger } from '../log';
import type { AppEnv } from '../auth/context';

const opts = { publicOrigin: 'https://shawarma.example' };

test('the app and public pages ask for Trusted Types in report-only mode; the runtime and the embed do not', () => {
  const app = pageSecurityHeaders(opts, '<html></html>', false);
  expect(app['Content-Security-Policy-Report-Only']).toBe(`require-trusted-types-for 'script'; report-uri ${CSP_REPORT_PATH}; report-to csp`);
  expect(app['Reporting-Endpoints']).toBe(`csp="${CSP_REPORT_PATH}"`);
  // the enforced policy is unchanged: nothing is blocked
  expect(app['Content-Security-Policy']).not.toMatch(/trusted-types/);
  for (const kind of [true, 'embed'] as const) expect(pageSecurityHeaders(opts, '<html></html>', kind)['Content-Security-Policy-Report-Only'], String(kind)).toBeUndefined();
});

test('both report forms are read; the page and file lose their query', () => {
  expect(parseCspReports({ 'csp-report': { 'document-uri': 'https://shawarma.example/s/abc?checkout=secret', 'violated-directive': 'require-trusted-types-for', 'effective-directive': 'require-trusted-types-for', 'script-sample': 'Element innerHTML|<p>hi</p>', 'source-file': 'https://shawarma.example/assets/index-1.js?x=1', 'line-number': 12 } }))
    .toEqual([{ directive: 'require-trusted-types-for', sample: 'Element innerHTML|<p>hi</p>', file: '/assets/index-1.js', line: 12, page: '/s/abc' }]);
  expect(parseCspReports([{ type: 'csp-violation', body: { documentURL: 'https://shawarma.example/', effectiveDirective: 'require-trusted-types-for', sample: 'Element innerHTML|x@y.com', sourceFile: 'https://shawarma.example/assets/a.js', lineNumber: 3 } }, { type: 'deprecation', body: {} }]))
    .toEqual([{ directive: 'require-trusted-types-for', sample: 'Element innerHTML|[email]', file: '/assets/a.js', line: 3, page: '/' }]);
  expect(parseCspReports({ nope: 1 })).toEqual([]);
  expect(parseCspReports('x')).toEqual([]);
});

test('POST /api/csp-report: 204, logged, at most 20 lines a minute; junk is refused', async () => {
  const lines: string[] = [];
  const quiet: Logger = { debug() {}, info: (m: string) => { lines.push(m); }, warn() {}, error() {}, child: () => quiet } as unknown as Logger;
  const restore = setLogger(quiet);
  try {
    const app = new Hono<AppEnv>();
    let t = 0;
    registerCspReports(app, () => t);
    const body = JSON.stringify({ 'csp-report': { 'effective-directive': 'require-trusted-types-for', 'script-sample': 'Element innerHTML|x' } });
    const post = (b: string) => app.request(CSP_REPORT_PATH, { method: 'POST', headers: { 'content-type': 'application/csp-report' }, body: b });
    for (let i = 0; i < 25; i++) expect((await post(body)).status).toBe(204);
    expect(lines.filter((l) => l === 'csp report-only violation')).toHaveLength(20);
    t = 61_000;
    await post(body);
    expect(lines).toContain('csp reports dropped (rate)');
    expect((await post('not json')).status).toBe(400);
    expect((await post('x'.repeat(40 * 1024))).status).toBe(413);
  } finally { restore(); }
});
