// Who may make the game files (render/gamePack.ts). The one place that decides it: every way in (the app, /v1, /mcp and
// each run of the worker) asks here. The rule is the plan gate's (billing/entitlements.ts):
// a plan, a game pass with a place for this track, or this track paid for once (it is sold for one game: its loops and
// levels come with it, though the parts pack does not).
import type { Queryable } from '../db';
import { planGate } from '../billing/entitlements';
import { proOffer } from './hosted';

export type GameRefusal = { error: string; code: string; canUpgrade?: boolean };

export async function gameFilesLimit(db: Queryable, userId: string, now = new Date(), projectId?: string): Promise<GameRefusal | null> {
  const gate = await planGate(db, userId, { now, projectId });
  if (gate.files.layers || gate.via === 'track') return null;
  const offer = await proOffer(db, userId);
  const Offer = `${offer[0].toUpperCase()}${offer.slice(1)}`;
  return { error: `The game files are part of Pro. ${Offer} to get this track ready for a game.`, code: 'pro_game', canUpgrade: true };
}
