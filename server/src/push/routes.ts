// Push messages: the app's routes (push/service.ts has the rules). Signed in only, each for the signed-in person;
// rate-limited per person (http/routes.ts registers `push` from auth/limits.ts).
//
//   GET    /api/push                  -> { on: false } | { on: true, publicKey, prefs: { friend, free }, devices: [endpoint] }
//   POST   /api/push/subscription     { endpoint, keys: { p256dh, auth }, timeZone? } -> { ok } (this device said yes; also
//                                      sent again on each app load while it is subscribed: the endpoint can change, and
//                                      "seen" is when the app was last opened there)
//   DELETE /api/push/subscription     { endpoint } -> { ok }  ("Turn off on this device")
//   PUT    /api/push/prefs            { friend?, free? } -> { prefs }  (the Settings switches)
//   POST   /api/push/opened           { id } -> { ok }  (the worker: a notification was tapped)
//   GET    /api/admin/push            the admin's Push block (behind the admin check of operator/routes.ts)
// Off (no VAPID keys, or SHAWARMA_PUSH_WORKER=off): GET says so, and nothing is stored.
import type { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../auth/context';
import { hashToken, sessionToken } from '../auth/sessions';
import { pushEndpointAllowed, type PushService } from './service';

const b64u = (min: number, max: number) => z.string().min(min).max(max).regex(/^[\w-]+=*$/);
const subBody = z.object({
  endpoint: z.string().max(1024),
  keys: z.object({ p256dh: b64u(80, 100), auth: b64u(16, 30) }),
  expirationTime: z.number().nullable().optional(),
  timeZone: z.string().max(64).nullable().optional(),
});
const endpointBody = z.object({ endpoint: z.string().max(1024) }).strict();
const prefsBody = z.object({ friend: z.boolean().optional(), free: z.boolean().optional() }).strict();
const openedBody = z.object({ id: z.number().int().positive() }).strict();

const json = async (c: { req: { json(): Promise<unknown> } }) => { try { return await c.req.json(); } catch { return undefined; } };

export function registerPush(app: Hono<AppEnv>, push: PushService) {
  app.get('/api/push', async (c) => {
    c.header('Cache-Control', 'no-store');
    if (!push.on) return c.json({ on: false });
    const id = c.get('user').id;
    return c.json({ on: true, publicKey: push.publicKey, prefs: await push.prefs(id), devices: (await push.devices(id)).map((d) => d.endpoint) });
  });

  app.post('/api/push/subscription', async (c) => {
    if (!push.on) return c.json({ error: 'Messages are off.', code: 'off' }, 404);
    const parsed = subBody.safeParse(await json(c));
    if (!parsed.success || !pushEndpointAllowed(parsed.data.endpoint)) return c.json({ error: 'This browser’s messages can’t be used.', code: 'invalid' }, 400);
    const p256dh = Buffer.from(parsed.data.keys.p256dh, 'base64url');
    if (p256dh.length !== 65 || p256dh[0] !== 0x04 || Buffer.from(parsed.data.keys.auth, 'base64url').length !== 16) {
      return c.json({ error: 'This browser’s messages can’t be used.', code: 'invalid' }, 400);
    }
    const token = sessionToken(c);
    // a subscription lives as long as the session that made it (push/service.ts): no session, no subscription
    if (!token) return c.json({ error: 'Sign in again to turn messages on.', code: 'session' }, 401);
    const saved = await push.save(c.get('user').id, {
      endpoint: parsed.data.endpoint,
      // stored in one spelling (base64url without padding), whatever the browser sent
      keys: { p256dh: p256dh.toString('base64url'), auth: Buffer.from(parsed.data.keys.auth, 'base64url').toString('base64url') },
      timeZone: parsed.data.timeZone ?? null,
    }, { userAgent: c.req.header('user-agent'), sessionHash: hashToken(token) });
    if (saved === 'taken') return c.json({ error: 'This browser’s messages belong to another account here. Turn them off and on again in this browser.', code: 'taken' }, 409);
    return c.json({ ok: true });
  });

  app.delete('/api/push/subscription', async (c) => {
    const parsed = endpointBody.safeParse(await json(c));
    if (!parsed.success) return c.json({ error: 'Which device?', code: 'invalid' }, 400);
    await push.remove(c.get('user').id, parsed.data.endpoint);
    return c.json({ ok: true });
  });

  app.put('/api/push/prefs', async (c) => {
    const parsed = prefsBody.safeParse(await json(c));
    if (!parsed.success) return c.json({ error: 'Say yes or no.', code: 'invalid' }, 400);
    return c.json({ prefs: await push.setPrefs(c.get('user').id, parsed.data) });
  });

  app.post('/api/push/opened', async (c) => {
    const parsed = openedBody.safeParse(await json(c));
    if (parsed.success) await push.opened(c.get('user').id, parsed.data.id);
    return c.json({ ok: true });
  });

  app.get('/api/admin/push', async (c) => c.json(await push.report()));
}
