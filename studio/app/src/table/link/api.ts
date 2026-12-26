// The player link's calls (server/src/table/routes.ts), and its live line: server-sent events read with fetch, because
// the host's and the helper's key go in a header, never in an address.
import type { AmbienceId } from '../ambience/list';
import type { EffectId } from '../sounds/effects';
import type { DeckStep } from '../../runtime/protocol';
import type { Ending, Theme, TuneForm } from '@shawarma/shared';

export interface RoomState { scene: string | null; startMs: number; cps: number; strengths: DeckStep[]; amb: Partial<Record<AmbienceId, number>>; drumsOff: boolean; dark: boolean }
export type RoomMoment = { do: 'effect'; id: EffectId } | { do: 'ending'; which: Ending; bar: number; scene: string } | { do: 'theme'; theme: Pick<Theme, 'kind' | 'steps'>; form: TuneForm; bar: number; scene: string };
export type RoomTap = { do: 'scene'; id: string } | { do: 'off' } | { do: 'strength'; strength: number } | { do: 'effect'; id: EffectId } | { do: 'ending'; which: Ending };
export interface Keys { id: string; hostKey: string; helperKey: string }
export interface RoomInfo { id: string; share: string | null; state: RoomState | null; packsUrl?: string }
export type LineEvent = { event: 'state'; data: RoomState | null } | { event: 'moment'; data: RoomMoment } | { event: 'tap'; data: RoomTap } | { event: 'here'; data: { players: number } } | { event: 'board' | 'load'; data: string[] } | { event: 'closed' | 'full' | 'beat'; data: unknown };

const AT = '/api/table/rooms';
export class RoomError extends Error { constructor(readonly status: number) { super(`room ${status}`); } }
const post = async (path: string, body: unknown, key?: string) => {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(key ? { 'X-Table-Key': key } : {}) }, body: JSON.stringify(body) });
  if (!r.ok) throw new RoomError(r.status);
  return r.json() as Promise<unknown>;
};
export const openRoom = (share?: string) => post(AT, share ? { share } : {}) as Promise<Keys>;
export const sendState = (k: Keys, state: RoomState, board: string[]) => post(`${AT}/${k.id}/state`, { state, board }, k.hostKey);
export const sendMoment = (k: Keys, m: RoomMoment) => post(`${AT}/${k.id}/moment`, m, k.hostKey);
export const sendTap = (id: string, key: string, t: RoomTap) => post(`${AT}/${id}/tap`, t, key) as Promise<{ heard: boolean }>;
export const closeRoom = (k: Keys) => post(`${AT}/${k.id}/close`, {}, k.hostKey);
export async function getRoom(id: string): Promise<RoomInfo> { const r = await fetch(`${AT}/${id}`); if (!r.ok) throw new RoomError(r.status); return r.json() as Promise<RoomInfo>; }
export const askClock = async () => { const r = await fetch('/api/table/clock', { cache: 'no-store' }); return ((await r.json()) as { now: number }).now; };

/** The events in a piece of the line; what is left waits for the next piece. */
export function readEvents(text: string): { events: LineEvent[]; rest: string } {
  const parts = text.replace(/\r/g, '').split('\n\n');
  const rest = parts.pop()!;
  const events: LineEvent[] = [];
  for (const p of parts) {
    let event = '', data = '';
    for (const line of p.split('\n')) { if (line.startsWith('event:')) event = line.slice(6).trim(); else if (line.startsWith('data:')) data += line.slice(5).trim(); }
    if (!event) continue;
    try { events.push({ event, data: JSON.parse(data || 'null') } as LineEvent); } catch { /* a broken line: the next state has it all */ }
  }
  return { events, rest };
}

/** Listens until stopped, and comes back by itself when the connection drops. `up`: false while it is away. */
export function listenRoom(id: string, key: string | undefined, on: (e: LineEvent) => void, up: (ok: boolean) => void): () => void {
  let stopped = false, tries = 0;
  let ac: AbortController;
  const again = () => { if (!stopped) setTimeout(() => void run(), Math.min(8000, 400 * 2 ** tries++)); };
  async function run(): Promise<void> {
    if (stopped) return;
    ac = new AbortController();
    // the server sends a beat every 20 s: silence for longer is a dead line
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const alive = () => { clearTimeout(quiet); quiet = setTimeout(() => ac.abort(), 50_000); };
    try {
      alive();
      const r = await fetch(`${AT}/${id}/events`, { headers: key ? { 'X-Table-Key': key } : {}, signal: ac.signal, cache: 'no-store' });
      if (r.status === 404) { on({ event: 'closed', data: null }); stopped = true; return; }
      if (!r.ok || !r.body) throw new RoomError(r.status);
      up(true); tries = 0;
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let rest = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        alive();
        const got = readEvents(rest + value);
        rest = got.rest;
        for (const e of got.events) { on(e); if (e.event === 'closed') { stopped = true; return; } if (e.event === 'full') return; }
      }
    } catch { /* below */ } finally { clearTimeout(quiet); if (!stopped) { up(false); again(); } }
  }
  void run();
  return () => { stopped = true; ac?.abort(); };
}
