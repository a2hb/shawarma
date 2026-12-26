import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';

// The rule after the iPhone check (fault F7): no screen a person sees shows an error's own text (a guard's
// "forbidden origin", a gateway's page, a fetch's "Load failed"). Failures go through songs/pageError.ts:
// serverErrorText / playErrorText on the public pages, appErrorText everywhere else (it keeps the sentences the app
// and the server wrote for people, and says the rest in plain words).
const SRC = path.join(__dirname, '..');
const RAW = /\b(?:e|err|ex)\.message\b|\((?:e|err) as Error\)\.message|\bm\.error\.message\b/;

/** Raw on purpose, with the reason. */
const ALLOWED: { match: RegExp; why: string }[] = [
  { match: /^console\//, why: 'the code console: the engine\'s own errors for the person writing code' },
  { match: /^admin\//, why: 'the owner\'s admin pages' },
  { match: /^developer\/DevelopmentPage\.tsx$/, why: 'the developer page (API keys): for developers' },
  { match: /^runtime\//, why: 'the song runtime carries errors across its frame; the app decides what to show' },
  { match: /^editor\/Editor\.tsx$/, why: 'a code error marked on its line in the code editor' },
  { match: /^chat\/saveCheck\.ts$/, why: 'the check of the person\'s own code ("does not run: …"), shown with the code' },
  { match: /^errorReports\.ts$/, why: 'log only: the report sent to our error log' },
  { match: /^songs\/pageError\.ts$/, why: 'the mapping itself' },
];
/** A single line may be raw when it says why: `// raw-ok: <reason>` (log-only, a comparison, a server sentence). */
const LINE_OK = /\/\/ raw-ok: \S/;

const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
  const p = path.join(dir, d.name);
  if (d.isDirectory()) return files(p);
  return /\.(ts|tsx)$/.test(d.name) && !/\.test\.tsx?$/.test(d.name) ? [p] : [];
});

describe('no raw error text on any screen a person sees', () => {
  test('every file outside the allow-list', () => {
    const raw: string[] = [];
    for (const f of files(SRC)) {
      const rel = path.relative(SRC, f).split(path.sep).join('/');
      if (ALLOWED.some((a) => a.match.test(rel))) continue;
      fs.readFileSync(f, 'utf8').split('\n').forEach((l, i) => { if (RAW.test(l) && !LINE_OK.test(l)) raw.push(`${rel}:${i + 1}: ${l.trim().slice(0, 140)}`); });
    }
    expect(raw).toEqual([]);
  });
  test('the public pages use the public mapping (serverErrorText / playErrorText)', () => {
    for (const f of ['songs/SongPage.tsx', 'library/LibraryPage.tsx', 'daily/DailyPage.tsx', 'table/BoardPage.tsx', 'account/LinkPage.tsx', 'developer/ConsentPage.tsx']) {
      expect(fs.readFileSync(path.join(SRC, f), 'utf8'), f).toMatch(/serverErrorText/);
    }
  });
  test('the crash screen says plain words; the error\'s text goes only into the problem report', () => {
    const crash = fs.readFileSync(path.join(SRC, 'feedback/CrashScreen.tsx'), 'utf8');
    expect(crash).toMatch(/<p className="crash-what">\{t\('chat\.trackPage\.err\.generic'\)\}<\/p>/);
  });
  test('the first-run track makers say plain words when the track cannot be made', () => {
    const app = fs.readFileSync(path.join(SRC, 'App.tsx'), 'utf8');
    expect(app.match(/t\('studio\.app\.createFailed', \{ error: note\(e\) \}\)/g) ?? []).toEqual([]);
  });
});
