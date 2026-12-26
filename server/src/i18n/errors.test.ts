// Every message a person reads in an API answer is in the catalogue (en.ts `error.*`), so an Arabic request gets it in
// Arabic (index.ts translateAnswers). The test reads the server's code: string literals given as `error:` or
// `message:`, thrown as one of the errors routes turn into answers, kept in a *_MESSAGE(S) constant, or a branch of a
// ternary on its own line. `${...}` in the code stands for a `{name}` in the catalogue. Literals that start with a
// lower-case letter are technical (protocol errors, logs) and are skipped; operator-only files are not read.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { friendlyApiError } from '@shawarma/shared';
import { en } from './en';
import { errorCode, isCatalogued, translateMessage, type ServerCatalogue } from './index';

const SRC = path.resolve(__dirname, '..');

/** The files whose messages reach people (the app, the sign-in sheet, the Development page, the home page's box). */
const FILES = [
  'auth/emailCode.ts', 'auth/laptopLink.ts', 'auth/limits.ts', 'auth/requireUser.ts', 'auth/google.ts',
  'billing/allowance.ts', 'billing/routes.ts', 'billing/spend.ts',
  'http/routes.ts', 'http/hosted.ts', 'http/account.ts', 'http/samples.ts', 'http/exports.ts', 'http/exportsList.ts', 'http/projectRoutes.ts', 'http/trash.ts',
  'projects/store.ts', 'projects/groups.ts',
  'shares/shares.ts', 'shares/routes.ts', 'shares/versions.ts', 'shares/pass.ts', 'shares/passRoutes.ts', 'demo/tryRoutes.ts', 'demo/shareChange.ts', 'commands/registry.ts', 'clips/routes.ts', 'http/parts.ts', 'render/partsPack.ts',
  'table/boards.ts', 'ai/agent.ts', 'agentApi/credentials.ts', 'agentApi/index.ts', 'push/routes.ts',
];

/** Messages people never read in the studio (or answers that are not sentences), with the reason. */
const ALLOWED = new Set<string>([
  // the agent's notes to the model (tool results), never shown to the person
  'You changed the code but did not call check_code after your last edit. Call check_code now and fix any problems.',
  'This request asked for no changes to the code: answer in words (offer the change instead).',
  // a reply cut off by the model: shown as the reply's own last words, from the model's stop reason (English for now)
  'Could not open Finder: {}',
  // billing's webhook and its JSON shape (Polar or a developer reads it)
  'Send {"interval": "month"} or {"interval": "year"}',
  // operator only
  'Not allowed',
  'No such track.',
  'No such board.',
]);

const ERROR_CLASSES = 'BadRequestError|NotFoundError|ConflictError|InvalidIdError|ShareError|CheckUnavailableError|SpendStopError|SampleError|KeyError|RenderLimitError|PackError|PackRefused';

/** Reads the string literal at `i` (', " or `), with `${...}` as `{}`; null when there is none. */
function literalAt(src: string, i: number): { text: string; end: number } | null {
  const q = src[i];
  if (q !== "'" && q !== '"' && q !== '`') return null;
  let out = '';
  let j = i + 1;
  while (j < src.length) {
    const ch = src[j];
    if (ch === '\\') { out += src[j + 1]; j += 2; continue; }
    if (ch === q) return { text: out, end: j + 1 };
    if (q === '`' && ch === '$' && src[j + 1] === '{') {
      // skip to the matching brace (nested literals and braces inside)
      let depth = 1; j += 2;
      while (j < src.length && depth) {
        const c = src[j];
        if (c === '{') depth++;
        else if (c === '}') depth--;
        else if (c === "'" || c === '"' || c === '`') { const inner = literalAt(src, j); if (inner) { j = inner.end; continue; } }
        j++;
      }
      out += '{}';
      continue;
    }
    if (q !== '`' && ch === '\n') return null;
    out += ch; j++;
  }
  return null;
}

/** The messages in one file's code (see the top of this file). */
export function messagesIn(src: string): string[] {
  const found: string[] = [];
  const anchors = [
    /\b(?:error|message)\s*:\s*/g,
    new RegExp(`new (?:${ERROR_CLASSES})\\(\\s*(?:\\d+\\s*,\\s*)?`, 'g'),
    /\bconst [A-Z_]*MESSAGES?[A-Z_]*\s*=\s*/g,
    /^\s*(?:\?|:)\s*/gm,
  ];
  for (const re of anchors) {
    for (const m of src.matchAll(re)) {
      const lit = literalAt(src, m.index! + m[0].length);
      if (lit) found.push(lit.text);
    }
  }
  // the values of a MESSAGES = { ... } object
  for (const block of src.matchAll(/MESSAGES = \{([\s\S]*?)\n\}/g)) {
    for (const m of block[1].matchAll(/^\s*\w+:\s*/gm)) {
      const lit = literalAt(block[1], m.index! + m[0].length);
      if (lit) found.push(lit.text);
    }
  }
  // people read sentences: they start with a capital letter (or a slash command) and have a space
  return found.filter((t) => /^[A-Z/]/.test(t) && t.includes(' '));
}

const normal = (s: string) => s.replace(/\{\w*\}/g, '{}');
const catalogued = new Set(Object.entries(en).filter(([k]) => k.startsWith('error.') || k.startsWith('phrase.'))
  .flatMap(([, m]) => (typeof m === 'string' ? [m] : Object.values(m))).map(normal));

test('every message people read in an API answer is in the server catalogue', () => {
  const missing: string[] = [];
  let seen = 0;
  for (const file of FILES) {
    const src = fs.readFileSync(path.join(SRC, file), 'utf8');
    for (const text of messagesIn(src)) {
      seen++;
      if (!catalogued.has(normal(text)) && !ALLOWED.has(normal(text))) missing.push(`${file}: ${text}`);
    }
  }
  expect(seen).toBeGreaterThan(80);   // the scan still finds the messages
  expect(missing, 'add these to server/src/i18n/en.ts (error.*), then run the ar.ts sync').toEqual([]);
});

// The app shows a server sentence as written only when the answer has a code (studio/app/src/songs/pageError.ts); the
// response boundary (index.ts codeFor) gives every catalogued error message its key as the code. A message people read
// that is catalogued only as a phrase (or not at all) would reach the app with no code and be replaced by plain words.
test('every message people read in an API answer gets a code at the response boundary', () => {
  const uncoded: string[] = [];
  let seen = 0;
  for (const file of FILES) {
    const src = fs.readFileSync(path.join(SRC, file), 'utf8');
    for (const text of messagesIn(src)) {
      if (ALLOWED.has(normal(text))) continue;
      seen++;
      // a value in each `${...}` (numbers fit every placeholder the catalogue has)
      if (!errorCode(text.replace(/\{\}/g, '2'))) uncoded.push(`${file}: ${text}`);
    }
  }
  expect(seen).toBeGreaterThan(80);
  expect(uncoded, 'give these an error.* entry in server/src/i18n/en.ts').toEqual([]);
  // the code is the key without "error.", and English and Arabic answers get the same one
  expect(errorCode('Project not found.')).toBe('studio.projectNotFound');
  expect(errorCode('invalid analysis body')).toBeNull();
  expect(errorCode('forbidden origin')).toBeNull();
});

test('the scan reads the forms messages are written in', () => {
  const src = [
    "return c.json({ error: 'That track is gone.', code: 'x' }, 404);",
    'throw new ShareError(`You can share ${N} new tracks a day.`, 429, "x");',
    'throw new SampleError(400, \'The file is empty.\');',
    'export const GLOBAL_CAP_MESSAGE = "Shawarma has reached a limit.";',
    'export const MESSAGES = {\n  invalidEmail: \'Enter your email.\',\n  busy: (h: number) => `x`,\n} as const;',
    "  return c.json({ error: onTrial()\n    ? \"You're on the trial.\"\n    : `You're on ${plan}.` }, 409);",
    "log.warn('could not store', { err });",
  ].join('\n');
  expect(messagesIn(src)).toEqual(expect.arrayContaining([
    'That track is gone.', 'You can share {} new tracks a day.', 'The file is empty.', 'Shawarma has reached a limit.',
    'Enter your email.', "You're on the trial.", "You're on {}.",
  ]));
});

test("the assistant's friendly errors (shared/apiErrors.ts) are in the catalogue", () => {
  const api = (status: number, type: string, message: string) => `${status} ${JSON.stringify({ type: 'error', error: { type, message } })}`;
  const raws = [
    api(401, 'authentication_error', 'x'), api(403, 'permission_error', 'x'), api(400, 'invalid_request_error', 'Your credit balance is too low'),
    api(429, 'rate_limit_error', 'x'), api(529, 'overloaded_error', 'x'), api(413, 'request_too_large', 'x'), api(500, 'api_error', 'x'),
    api(400, 'invalid_request_error', 'bad thing'), 'Connection error.',
  ];
  for (const raw of raws) {
    for (const hosted of [false, true]) {
      const { message } = friendlyApiError(raw, { hosted });
      expect(isCatalogued(message), message).toBe(true);
    }
  }
});

// a made-up Arabic catalogue: each value marked, so the test can see which entry answered
const fake = new Proxy({} as ServerCatalogue, {
  get: (_, key: string) => {
    const m = (en as Record<string, unknown>)[key];
    if (key === 'phrase.minutes') return { one: 'دقيقة', two: 'دقيقتين', few: '{count} دقائق', many: '{count} دقيقة', other: '{count} دقيقة' };
    if (key === 'phrase.rate.emailCode') return 'رموز الدخول لهذا البريد';
    if (key === 'error.auth.rate') return 'محاولات كثيرة ({what}). انتظر {wait} وجرّب مرة ثانية.';
    if (key === 'error.studio.otherTrackBusy') return 'شاورما لسه يشتغل على {song}.';
    if (key === 'error.auth.wrong') return { one: 'الرمز غلط. باقي محاولة.', two: 'الرمز غلط. باقي محاولتين.', few: 'الرمز غلط. باقي {count} محاولات.', other: 'الرمز غلط. باقي {count} محاولة.' };
    return typeof m === 'string' ? `AR:${m}` : m;
  },
});

test('an English message becomes the Arabic one, its pieces too', () => {
  expect(translateMessage('ar', 'That track is gone.', fake)).toBe('AR:That track is gone.');
  expect(translateMessage('ar', 'Too many sign-in codes for this address in a short time. Wait 3 minutes and try again.', fake))
    .toBe('محاولات كثيرة (رموز الدخول لهذا البريد). انتظر 3 دقائق وجرّب مرة ثانية.');
  // a name the person chose is kept as it is, even when it looks like a phrase
  expect(translateMessage('ar', 'Shawarma is still working on uploads. This message goes as soon as it finishes.', fake)).toBe('شاورما لسه يشتغل على uploads.');
  // plurals: the count picks the Arabic form
  expect(translateMessage('ar', 'That code is wrong. 2 tries left.', fake)).toBe('الرمز غلط. باقي محاولتين.');
  expect(translateMessage('ar', 'That code is wrong. 1 try left.', fake)).toBe('الرمز غلط. باقي محاولة.');
  // a day the English message writes is written in Arabic too
  const out = translateMessage('ar', "You've used up this month's chat use. It resets on January 14.");
  expect(out).toContain('14 يناير');
  expect(out).not.toMatch(/January/);
  // unknown words and English requests pass through
  expect(translateMessage('ar', 'something technical: 42', fake)).toBe('something technical: 42');
  expect(translateMessage('en', 'That track is gone.', fake)).toBe('That track is gone.');
});
