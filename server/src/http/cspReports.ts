// Trusted Types, watched first: the app's pages send a report-only policy that asks for Trusted Types at every DOM
// script sink (innerHTML, outerHTML, insertAdjacentHTML, script.src ...). Nothing is blocked; the browser posts each
// place that would have been to POST /api/csp-report, and the server writes it to its log (a line per sink and file,
// a few a minute at most), so the sinks can be moved to one escaping policy before the policy is enforced. The song
// runtime is left out: Strudel evaluates song code (its own CSP, securityHeaders.ts).
import type { Hono } from 'hono';
import type { AppEnv } from '../auth/context';
import { log, redact } from '../log';

export const CSP_REPORT_PATH = '/api/csp-report';
/** The report-only policy of the app's pages: report-uri for every browser, report-to for those with the Reporting API. */
export const TRUSTED_TYPES_REPORT_ONLY = `require-trusted-types-for 'script'; report-uri ${CSP_REPORT_PATH}; report-to csp`;
export const REPORTING_ENDPOINTS = `csp="${CSP_REPORT_PATH}"`;

const MAX_BODY = 32 * 1024;
const PER_MINUTE = 20;
const cut = (s: unknown, n: number) => (typeof s === 'string' ? redact(s).replace(/[\r\n]+/g, ' ').slice(0, n) : '');
/** The file only (no query: a URL can carry a checkout id), as `/assets/name.js`. */
const fileOf = (u: unknown) => { if (typeof u !== 'string') return ''; try { return new URL(u).pathname.slice(0, 120); } catch { return cut(u, 40); } };

export interface CspViolation { directive: string; sample: string; file: string; line: number | null; page: string }

/** The violations in a report, either form: report-uri's {"csp-report": {...}} or the Reporting API's [{type, body}]. */
export function parseCspReports(raw: unknown): CspViolation[] {
  const bodies: Record<string, unknown>[] = [];
  if (Array.isArray(raw)) {
    for (const r of raw.slice(0, 20)) if (r && typeof r === 'object' && (r as { type?: unknown }).type === 'csp-violation' && typeof (r as { body?: unknown }).body === 'object' && (r as { body?: unknown }).body) bodies.push((r as { body: Record<string, unknown> }).body);
  } else if (raw && typeof raw === 'object' && typeof (raw as Record<string, unknown>)['csp-report'] === 'object') {
    bodies.push((raw as Record<string, Record<string, unknown>>)['csp-report']);
  }
  return bodies.map((b) => ({
    directive: cut(b.effectiveDirective ?? b['effective-directive'] ?? b['violated-directive'], 60),
    // the first 40 characters of what reached the sink: "Element innerHTML|<p>..." (a browser sends no more)
    sample: cut(b.sample ?? b['script-sample'], 80),
    file: fileOf(b.sourceFile ?? b['source-file']),
    line: Number.isInteger(b.lineNumber ?? b['line-number']) ? Number(b.lineNumber ?? b['line-number']) : null,
    page: fileOf(b.documentURL ?? b['document-uri']),
  })).filter((v) => v.directive);
}

/** POST /api/csp-report: signed out too; always 204, never stored, a few log lines a minute at most. */
export function registerCspReports(app: Hono<AppEnv>, now: () => number = Date.now): void {
  let minute = 0, count = 0, dropped = 0;
  app.post(CSP_REPORT_PATH, async (c) => {
    if (Number(c.req.header('content-length') ?? 0) > MAX_BODY) return c.body(null, 413);
    let raw: unknown;
    try { const text = await c.req.text(); if (text.length > MAX_BODY) return c.body(null, 413); raw = JSON.parse(text); } catch { return c.body(null, 400); }
    const m = Math.floor(now() / 60_000);
    if (m !== minute) {
      if (dropped) log.info('csp reports dropped (rate)', { dropped });
      minute = m; count = 0; dropped = 0;
    }
    for (const v of parseCspReports(raw)) {
      if (count >= PER_MINUTE) { dropped += 1; continue; }
      count += 1;
      log.info('csp report-only violation', { ...v });
    }
    return c.body(null, 204);
  });
}
