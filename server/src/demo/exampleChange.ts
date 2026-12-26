// "Change this beat by asking" on the Learn pages: one of the site's own examples, changed once by a visitor with no
// account.
//
//   POST /api/try/example { example, chip } or { example, change } -> { song, change }: the changed example, a track of the
//        visitor's like the home page's (kept, shared and played by the same routes); or { fallback: true, left }
//
// The page sends the example's KEY, never code: the code comes from the list the app's build wrote next to its pages
// (dist/try-examples.json, studio/app scripts/prerender.mjs), so nobody can have other code changed here. Everything after
// that is the home page's one free change (demo/tryRoutes.ts makeChange): the visitors' model, bounds and daily budget, the
// SAME count per address and day (CHANGE_PER_IP), one change per example and phone.
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../auth/context';
import { requestLang } from '../i18n';
import type { Lang } from '@shawarma/shared';

export const EXAMPLE_API = '/api/try/example';
export const EXAMPLES_FILE = 'try-examples.json';
export type ExampleList = Record<string, { code: string; name: Record<Lang, string> }>;

const keyOf = z.object({ example: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/) });

/** The build's list, read again when a new build wrote it. No build (a dev server): no examples. */
export function exampleList(appDist: string | undefined): () => Promise<ExampleList> {
  let kept: { at: number; list: ExampleList } | null = null;
  return async () => {
    if (!appDist) return {};
    const file = path.join(path.resolve(appDist), EXAMPLES_FILE);
    const at = (await fs.stat(file).catch(() => null))?.mtimeMs;
    if (at === undefined) return {};
    if (kept?.at !== at) kept = { at, list: JSON.parse(await fs.readFile(file, 'utf8')) as ExampleList };
    return kept.list;
  };
}

export interface ExampleKit<Ask> {
  byIp: MiddlewareHandler<AppEnv>;
  examples: () => Promise<ExampleList>;
  /** What was asked (the change route's own body rules), or null when it is not a change. */
  parse(body: unknown): Ask | null;
  /** Answers with the free change of this example for this visitor (tryRoutes.ts). */
  change(c: Context<AppEnv>, example: { key: string; code: string; name: string }, ask: Ask): Promise<Response>;
}

export function registerExampleChange<Ask>(app: Hono<AppEnv>, kit: ExampleKit<Ask>): void {
  app.post(EXAMPLE_API, kit.byIp, async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const key = keyOf.safeParse(body);
    const { example: _example, ...rest } = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const ask = key.success ? kit.parse(rest) : null;
    if (!key.success || !ask) return c.json({ error: 'Say what to change, in a few words.', code: 'invalid' }, 400);
    const list = await kit.examples();
    const found = Object.hasOwn(list, key.data.example) ? list[key.data.example] : null;
    if (!found) return c.json({ error: 'That track is gone.', code: 'not_found' }, 404);
    return kit.change(c, { key: key.data.example, code: found.code, name: found.name[requestLang(c)] ?? found.name.en }, ask);
  });
}
