// Learning from accept/reject: every decision about one of Shawarma's proposals (accepted, partly accepted,
// rejected, reverted) is indexed as an `edit` chunk (search/wire.ts queueProposalIndex). Settings turns it off or
// forgets it all.
import { tx, type Db, type Queryable } from '../db';
import type { Embedder } from './embedder';
import { searchExamples } from './search';

export const LEARNED_LIMIT = 3;

export async function learningEnabled(db: Queryable, userId: string): Promise<boolean> {
  const r = await db.query<{ on: boolean }>('select learn_from_decisions as on from users where id = $1', [userId]);
  return r.rows[0]?.on ?? true;
}

export async function setLearning(db: Queryable, userId: string, enabled: boolean): Promise<void> {
  await db.query('update users set learn_from_decisions = $2 where id = $1', [userId, enabled]);
}

export async function rememberedDecisions(db: Queryable, userId: string): Promise<number> {
  const r = await db.query<{ n: string }>(
    `select count(distinct split_part(source_ref, '#', 1)) as n from search_chunks
      where scope = 'private' and owner_id = $1 and kind = 'edit'`, [userId]);
  return Number(r.rows[0]?.n ?? 0);
}

/** One remembered decision as Settings lists it (newest first). */
export interface RememberedDecision { id: string; request: string; outcome: string; reason: string; song: string | null; at: string }

export async function listDecisions(db: Queryable, userId: string, limit = 200): Promise<RememberedDecision[]> {
  const r = await db.query<{ ref: string; title: string; content: string; at: Date }>(
    `select distinct on (split_part(source_ref, '#', 1)) split_part(source_ref, '#', 1) as ref, title, content, created_at as at
       from search_chunks where scope = 'private' and owner_id = $1 and kind = 'edit'
      order by split_part(source_ref, '#', 1), created_at desc`, [userId]);
  return r.rows
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, limit)
    .map((x) => ({
      id: x.ref, request: line(x.content, 'Request'), outcome: line(x.content, 'Outcome') || 'accepted', reason: line(x.content, 'Reason'),
      song: /in (.+?):/.exec(x.title)?.[1] ?? null, at: x.at.toISOString(),
    }));
}

/** The source_ref that stands for "every decision" in search_forgotten. */
export const FORGOT_ALL = '*';

/**
 * Records the forget and deletes the chunks. The person's row is locked first: an index job checks under the same
 * lock, so it either writes before the forget (and the delete removes it) or sees the forget.
 */
async function forget(db: Db, userId: string, ref: string, del: (q: Queryable) => Promise<number>): Promise<number> {
  return tx(db, async (q) => {
    if (!(await q.query('select 1 from users where id = $1 for update', [userId])).rowCount) return 0;
    if (ref === FORGOT_ALL || /^proposal:[^#]{1,250}$/.test(ref)) await q.query(
      `insert into search_forgotten (owner_id, source_ref) values ($1, $2)
       on conflict (owner_id, source_ref) do update set forgotten_at = now()`, [userId, ref]);
    return del(q);
  });
}

/** Forgets one remembered decision (all its chunks); returns whether there was one. */
export async function forgetDecision(db: Db, userId: string, id: string): Promise<boolean> {
  const n = await forget(db, userId, id, async (q) => (await q.query(
    `delete from search_chunks where scope = 'private' and owner_id = $1 and kind = 'edit' and split_part(source_ref, '#', 1) = $2`, [userId, id])).rowCount ?? 0);
  return n > 0;
}

/** "Forget what it learned": deletes every remembered decision; returns how many. */
export async function forgetDecisions(db: Db, userId: string): Promise<number> {
  return forget(db, userId, FORGOT_ALL, async (q) => {
    const n = await rememberedDecisions(q, userId);
    await q.query(`delete from search_chunks where scope = 'private' and owner_id = $1 and kind = 'edit'`, [userId]);
    return n;
  });
}

const line = (content: string, key: string) => new RegExp(`^${key}: (.*)$`, 'm').exec(content)?.[1]?.trim() ?? '';
const DID: Record<string, string> = { accepted: 'Accepted', partial: 'Partly accepted', rejected: 'Rejected', reverted: 'Accepted, then reverted' };

export async function learnedPreface(db: Db, embedder: Embedder | null, userId: string, message: string): Promise<string | null> {
  try {
    if (!message.trim() || !(await learningEnabled(db, userId))) return null;
    const hits = await searchExamples(db, embedder, { userId, query: message, kinds: ['edit'], limit: LEARNED_LIMIT * 3 });
    const seen = new Set<string>();
    const lines: string[] = [];
    for (const h of hits) {
      const proposal = h.sourceRef.split('#')[0];
      if (seen.has(proposal)) continue;
      seen.add(proposal);
      const outcome = line(h.content, 'Outcome') || 'accepted';
      const reason = line(h.content, 'Reason');
      const summary = line(h.content, 'Summary');
      const where = /in (.+?):/.exec(h.title)?.[1];
      lines.push(`- ${DID[outcome] ?? 'Accepted'}${where ? ` (in ${where})` : ''}: asked "${line(h.content, 'Request')}"${summary ? `; you changed: ${summary}` : ''}${reason ? `; their reason: ${reason}` : ''}`);
      if (lines.length === LEARNED_LIMIT) break;
    }
    if (!lines.length) return null;
    return `NOTE: How this user decided on similar requests before (any of their tracks). Follow what they kept; don't repeat what they rejected or reverted unless they ask for it:\n${lines.join('\n')}`;
  } catch {
    return null;
  }
}
