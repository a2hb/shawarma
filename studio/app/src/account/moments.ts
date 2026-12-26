// Moments of an account that only the app can see, for the admin view's Week 2 table (server: operator/week2.ts,
// POST /api/me/moments): the first sound heard, the upgrade card shown in place of the chat box ("limit shown"),
// and the upgrade box opened ("upgrade tapped"). A kind only: no text, no page, no device. The last two are also
// counted with Umami (seo/track.ts), where they join the sign-up and payment steps. Hosted accounts only; a
// failed send is dropped (the next one tries again).
import { useEffect } from 'react';
import { track } from '../seo/track';

export type Moment = 'first_sound' | 'limit_shown' | 'upgrade_tapped';

export interface MomentDeps {
  send(kind: Moment): Promise<boolean>;
  count(event: 'limit-shown' | 'upgrade-open', data: Record<string, string>): void;
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
}

const send = async (kind: Moment): Promise<boolean> => {
  try {
    const r = await fetch('/api/me/moments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind }), keepalive: true });
    return r.ok;
  } catch { return false; }
};
const storage = () => { try { return window.localStorage; } catch { return null; } };
const live = (): MomentDeps => ({ send, count: (e, d) => track(e, d), storage: storage() });

export const firstSoundKey = (userId: string) => `shawarma-first-sound:${userId}`;
/** Limit cards already counted in this page load, by account and code. */
const shown = new Set<string>();

/** The account heard a track play. Sent until the server has it once, then never again from this browser. */
export async function noteFirstSound(userId: string, deps: MomentDeps = live()): Promise<void> {
  const key = firstSoundKey(userId);
  try { if (deps.storage?.getItem(key)) return; } catch { /* no storage: the server keeps one row anyway */ }
  if (await deps.send('first_sound')) { try { deps.storage?.setItem(key, '1'); } catch { /* full or blocked */ } }
}

/** The upgrade card took the chat box's place (`code`: why, e.g. pro_required). Once per page load and code. */
export function noteLimitShown(userId: string, code: string, deps: MomentDeps = live(), seen: Set<string> = shown): void {
  const k = `${userId}:${code}`;
  if (seen.has(k)) return;
  seen.add(k);
  deps.count('limit-shown', { code });
  void deps.send('limit_shown');
}

/** The person opened the upgrade box (any of its buttons). */
export function noteUpgradeTapped(deps: MomentDeps = live()): void {
  deps.count('upgrade-open', {});
  void deps.send('upgrade_tapped');
}

/** Watches the app's own state for the three moments. `userId` is null outside hosted mode: nothing is sent. */
export function useAccountMoments(s: { userId: string | null; playing: boolean; limitCode: string | null; upgradeOpen: boolean }): void {
  useEffect(() => { if (s.userId && s.playing) void noteFirstSound(s.userId); }, [s.userId, s.playing]);
  useEffect(() => { if (s.userId && s.limitCode) noteLimitShown(s.userId, s.limitCode); }, [s.userId, s.limitCode]);
  useEffect(() => { if (s.userId && s.upgradeOpen) noteUpgradeTapped(); }, [s.userId, s.upgradeOpen]);
}
