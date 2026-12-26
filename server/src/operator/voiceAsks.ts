// Asks for a singing voice or sung words. The rule is here, in one place: the English and Arabic words that make a
// chat request an ask, and the short category it gets. The log (table voice_asks, migration 057) keeps the category,
// the time and how the reply ended: never the chat text. The chat is read from where the last read stopped
// (week2_state.chat_scanned_id), so the asks from before this log existed are counted too, and a request is never
// counted twice.
import type { Db, Queryable } from '../db';

export const VOICE_ASK_KINDS = ['sung_words', 'rap', 'humming', 'singing', 'voice'] as const;
export type VoiceAskKind = typeof VOICE_ASK_KINDS[number];
export type VoiceAskOutcome = 'change' | 'words' | 'cut' | 'none';

/**
 * THE WORD LIST. Whole words or phrases, lower case; the first kind with a match wins (the order of VOICE_ASK_KINDS).
 * Arabic is written as normalise() leaves it: no marks, أ إ آ as ا, ى as ي, ة as ه. An Arabic word also matches
 * behind و ف ب ل and ال ("والمغني", "بالكلمات").
 */
export const VOICE_WORDS: Record<VoiceAskKind, { en: string[]; ar: string[] }> = {
  sung_words: {
    en: ['lyric', 'lyrics', 'sung words', 'sing words', 'sings words', 'singing words', 'sing the words', 'sings the words', 'words sung', 'words to sing', 'spoken word', 'spoken words'],
    ar: ['كلمات', 'كلمات الاغنيه', 'قصيده مغناه'],
  },
  rap: {
    // "a rap beat" is a style, not a voice: only the person rapping counts
    en: ['raps', 'rapper', 'rappers', 'rapping', 'rap verse', 'rap vocals'],
    ar: ['رابر', 'يراب'],
  },
  humming: {
    en: ['hum', 'hums', 'hummed', 'humming'],
    ar: ['دندنه', 'يدندن', 'تدندن', 'دندن', 'همهمه'],
  },
  singing: {
    en: ['sing', 'sings', 'singing', 'singer', 'singers', 'sang', 'sung', 'acapella', 'a cappella'],
    ar: ['يغني', 'تغني', 'اغني', 'نغني', 'يغنون', 'يغنوا', 'غني', 'غنيلي', 'غنيها', 'غناء', 'غنا', 'غنائي', 'مغني', 'مغنيه', 'مغنين', 'مطرب', 'مطربه', 'موال'],
  },
  voice: {
    en: ['vocal', 'vocals', 'vocalist', 'vocalists', 'voice', 'voices'],
    ar: ['فوكال', 'فوكالز', 'صوت بشري', 'اصوات بشريه', 'صوت انسان', 'صوت رجال', 'صوت رجل', 'صوت بنت', 'صوت مره', 'صوت امراه', 'صوت حرمه'],
  },
};

/** Phrases that hold a word of the list and are not an ask: taken out before the words are looked for. */
export const NOT_VOICE = ['singing bowl', 'singing bowls', 'voice leading', 'voice memo'];
/** A word of the list right after one of these (up to two words between) is the opposite of an ask ("no vocals"). */
export const NEGATORS = { en: ['no', 'not', 'without', 'dont', "don't", 'remove', 'drop', 'never'], ar: ['بدون', 'بلا', 'غير', 'لا', 'ما', 'مابي', 'شيل', 'احذف'] };

const MARKS = /[\u064B-\u065F\u0670\u0640]/g;
/** Lower case, Arabic without marks and with one form per letter, curly quotes made straight. */
export function normalise(text: string): string {
  return text.toLowerCase().replace(MARKS, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[’‘]/g, "'");
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ +/g, '\\s+');
const L = '[\\p{L}\\p{N}]';
const AR_PREFIX = '(?:وال|بال|فال|لل|ال|و|ف|ب|ل)?';
const words = (list: string[], prefix = '') => new RegExp(`(?<!${L})${prefix}(?:${list.toSorted((a, b) => b.length - a.length).map(esc).join('|')})(?!${L})`, 'gu');
const RULES = VOICE_ASK_KINDS.map((kind) => ({ kind, en: words(VOICE_WORDS[kind].en), ar: words(VOICE_WORDS[kind].ar.map(normalise), AR_PREFIX) }));
const NOT = words(NOT_VOICE);
const NEG = new Set([...NEGATORS.en, ...NEGATORS.ar.map(normalise)]);

/** Whether the words before `at` say "not this": a negator among the last three words of the same sentence. */
function negated(text: string, at: number): boolean {
  const before = text.slice(0, at).split(/[.!?؟\n]/).pop() ?? '';
  return before.split(/[^\p{L}\p{N}']+/u).filter(Boolean).slice(-3).some((w) => NEG.has(w));
}

/** The kind of ask for a voice in one chat request, or null when it asks for none. Looks at the words only. */
export function voiceAsk(text: string): VoiceAskKind | null {
  const t = normalise(text).replace(NOT, ' ');
  for (const r of RULES) {
    for (const re of [r.en, r.ar]) {
      re.lastIndex = 0;
      for (let m = re.exec(t); m; m = re.exec(t)) if (!negated(t, m.index)) return r.kind;
    }
  }
  return null;
}

const BATCH = 2000;
/** After this long a request with no saved reply has none, and a reply's entries are all stored. */
export const TURN_SETTLE_MS = 10 * 60 * 1000;

/**
 * Reads the chat requests stored since the last read and logs the asks for a voice among them. Returns how many it
 * logged. One reader at a time (the state row is locked), and a request is logged once whatever happens.
 */
export async function scanVoiceAsks(db: Db): Promise<number> {
  let logged = 0;
  for (;;) {
    const c = await db.connect();
    let more = false;
    try {
      await c.query('begin');
      const from = (await c.query<{ id: string }>('select chat_scanned_id as id from week2_state for update')).rows[0]?.id ?? '0';
      const r = await c.query<{ id: string; project_id: string; user_id: string; at: Date; text: string | null }>(
        `select c.id, c.project_id, p.owner_id as user_id, c.created_at as at, c.body->>'text' as text
           from chat_entries c join projects p on p.id = c.project_id
          where c.role = 'user' and c.id > $1 order by c.id limit ${BATCH}`, [from]);
      for (const row of r.rows) {
        const kind = row.text ? voiceAsk(row.text) : null;
        if (!kind) continue;
        const ins = await c.query(
          'insert into voice_asks (user_id, project_id, chat_entry_id, kind, created_at) values ($1, $2, $3, $4, $5) on conflict (chat_entry_id) do nothing',
          [row.user_id, row.project_id, row.id, kind, row.at]);
        logged += ins.rowCount ?? 0;
      }
      if (r.rows.length) await c.query('update week2_state set chat_scanned_id = greatest(chat_scanned_id, $1)', [r.rows[r.rows.length - 1].id]);
      await c.query('commit');
      more = r.rows.length === BATCH;
    } catch (e) {
      await c.query('rollback').catch(() => {});
      throw e;
    } finally {
      c.release();
    }
    if (!more) return logged;
  }
}

/** The databases a read started from the chat path is running on (scanVoiceAsksSoon). */
const reading = new WeakSet<object>();

/**
 * The chat path's read: started, never waited for. A chat request must not wait on the log (the read takes the
 * state row's lock, and the first one after a deploy reads the whole history). One read at a time per database: a
 * request that arrives while one runs starts none (that read, or the next request's, or the admin view's, logs its
 * ask). A failed read goes to `onError` and never into the request. Returns whether it started one.
 */
export function scanVoiceAsksSoon(db: Db, onError: (e: unknown) => void): boolean {
  if (reading.has(db)) return false;
  reading.add(db);
  void (async () => {
    try {
      await scanVoiceAsks(db);
    } catch (e) {
      try { onError(e); } catch { /* the reporter itself failed: nothing more to do */ }
    } finally {
      reading.delete(db);
    }
  })();
  return true;
}

/**
 * Fills in how the reply to each logged ask ended, once its turn is over (the next request is there, or ten minutes
 * have passed): a change was made, it answered in words only, the reply was cut, or no reply was saved. With the
 * library sound the assistant logged as played in its place, when it logged one. An ask whose track is gone stays open.
 */
export async function fillVoiceOutcomes(db: Queryable, now = new Date()): Promise<void> {
  const open = await db.query<{ id: string; user_id: string; project_id: string; chat_entry_id: string; at: Date }>(
    'select id, user_id, project_id, chat_entry_id, created_at as at from voice_asks where outcome is null and project_id is not null and chat_entry_id is not null order by id limit 500');
  for (const a of open.rows) {
    const next = (await db.query<{ id: string | null; at: Date | null }>(
      `select id, created_at as at from chat_entries
        where project_id = $1 and id > $2 and role = 'user' and not coalesce((body->>'steered')::boolean, false) order by id limit 1`,
      [a.project_id, a.chat_entry_id])).rows[0];
    if (!next && now.getTime() - a.at.getTime() < TURN_SETTLE_MS) continue;
    const r = (await db.query<{ replies: number; proposals: number; cut: number }>(
      `select count(*)::int as replies, count(*) filter (where role = 'proposal')::int as proposals,
              count(*) filter (where ${CUT_SQL})::int as cut
         from chat_entries where project_id = $1 and id > $2 and ($3::bigint is null or id < $3) and role in ('assistant', 'proposal')`,
      [a.project_id, a.chat_entry_id, next?.id ?? null])).rows[0];
    const outcome: VoiceAskOutcome = r.replies === 0 ? 'none' : r.cut > 0 ? 'cut' : r.proposals > 0 ? 'change' : 'words';
    const gap = (await db.query<{ used: string }>(
      `select used_instead as used from sound_gaps
        where user_id = $1 and project_id = $2 and used_instead <> '' and created_at >= $3 and created_at < $4 order by id desc limit 1`,
      [a.user_id, a.project_id, a.at, next?.at ?? new Date(a.at.getTime() + TURN_SETTLE_MS)])).rows[0];
    await db.query('update voice_asks set outcome = $2, used_instead = $3 where id = $1 and outcome is null', [a.id, outcome, gap?.used ?? '']);
  }
}

/** A stored reply entry that shows the reply stopped before its end: a partial change, or only an error line. */
export const CUT_SQL = `(coalesce((body->>'partial')::boolean, false) or (role = 'assistant' and body->>'text' like '[error]%'))`;
