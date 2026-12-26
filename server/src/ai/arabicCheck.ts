// Arabic mode: after a reply, what the returned code really uses (the lead's sound, the darbuka) and whether every
// note is inside the picked maqam. Computed from the code by the check service (the events it plays), never from the
// model's own words. No AI call: it costs nothing on the person's allowance.
import { arabicLine, checkMaqam, isPitchedSound, leadOf, MAQAM_CLASH_SHARE, maqamOf, verticalClashes, type ArabicCard, type ArabicPicks, type EventRow, type Lang } from '@shawarma/shared';
import { inspect as realInspect, queryEvents as realQuery, queryNotes as realNotes, type CheckCaller } from '../check/client';
import { t } from '../i18n';

/** Most event listings one check asks for (each lists up to 200 events of one sound). */
export const MAX_QUERIES = 12;
/** Most pitched sounds one check reads (a track rarely has more than 5). */
const MAX_SOUNDS = 8;
/** The longest one check may take: it runs while the person's reply still holds their chat. */
export const CHECK_DEADLINE_MS = 10_000;

class OutOfTime extends Error {}
/** The promise, or OutOfTime once the deadline has passed. */
function before<T>(p: Promise<T>, deadline: number): Promise<T> {
  const left = deadline - Date.now();
  if (left <= 0) return Promise.reject(new OutOfTime());
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new OutOfTime()), left); })]).finally(() => clearTimeout(timer));
}

export interface ArabicCheckDeps {
  inspect?: typeof realInspect;
  queryEvents?: typeof realQuery;
  queryNotes?: typeof realNotes;
}

/** The card for a reply in Arabic mode. Never throws: a check that could not run gives `check: null`. */
export async function arabicCard(code: string, picks: ArabicPicks, who: CheckCaller & { extraSounds?: Iterable<string> } = {}, deps: ArabicCheckDeps & { deadlineMs?: number } = {}): Promise<ArabicCard> {
  const deadline = Date.now() + (deps.deadlineMs ?? CHECK_DEADLINE_MS);
  const inspect = deps.inspect ?? realInspect;
  const queryEvents = deps.queryEvents ?? realQuery;
  const lead = leadOf(picks.lead);
  let rep;
  try {
    rep = await before(inspect(code, { extraSounds: who.extraSounds, user: who.user }), deadline);
  } catch {
    return { picks, used: null, check: null };
  }
  if (!rep.ok) return { picks, used: null, check: null };
  const sounds = rep.sounds;
  const used = { lead: Boolean(lead && sounds.includes(lead.sound)), rhythm: sounds.some((s) => /^darbuka/.test(s)) };
  if (!maqamOf(picks.maqam)) return { picks, used, check: null };

  // every pitched event of the whole track (its arrange() length, or the cycles the check reads), listed per sound
  const total = rep.map?.totalCycles ?? rep.checkedCycles;
  let complete = !rep.truncated;
  let queries = 0;
  const rows: EventRow[] = [];
  const pitched = sounds.filter(isPitchedSound);
  if (pitched.length > MAX_SOUNDS) complete = false;
  try {
    for (const sound of pitched.slice(0, MAX_SOUNDS)) {
      // an event with a note and no sound plays the default synth: listed unfiltered, then picked out
      const filter = sound === 'triangle' ? undefined : sound;
      let from = 0;
      for (;;) {
        if (queries >= MAX_QUERIES) { complete = false; break; }
        queries++;
        const q = await before(queryEvents(code, from, total, filter, { user: who.user }), deadline);
        const mine = q.events.filter((e) => e.sound === sound);
        if (!q.clipped) { rows.push(...mine); break; }
        if (q.reason !== 'rows' || q.checkedToCycle <= from) { rows.push(...mine); complete = false; break; }
        // more events than one listing holds: keep those before the last listed cycle, then go on from it
        rows.push(...mine.filter((e) => e.cycle < q.checkedToCycle));
        from = q.checkedToCycle;
      }
      if (queries >= MAX_QUERIES) break;
    }
  } catch (e) {
    // out of time: what was read so far, said as only that (never "every note is inside")
    if (!(e instanceof OutOfTime) || !rows.length) return { picks, used, check: null };
    complete = false;
  }
  // the notes that sound together (one listing with lengths): a minor pad under a quarter-tone ney is inside the maqam
  // note by note and still beats. Left out when the listing is cut or the time is up.
  let clash: number | undefined;
  try {
    const q = await before((deps.queryNotes ?? realNotes)(code, 0, total, { user: who.user }), deadline);
    if (!q.clipped) clash = verticalClashes(q.notes, 0, total).share;
  } catch { /* no clash number */ }
  return { picks, used, check: { ...checkMaqam(rows, picks.maqam!), complete, ...(clash === undefined ? {} : { clash }) } };
}

/** The check as one sentence ("Every note is inside the maqam."), or null when there is nothing to say. */
export function checkLine(card: ArabicCard, lang: Lang): string | null {
  const c = card.check;
  if (!c || c.notes === 0) return null;
  if (c.outside.length) return t(lang, 'arabic.outside', { count: c.outside.length });
  if ((c.clash ?? 0) >= MAQAM_CLASH_SHARE) return t(lang, 'arabic.clash', { pct: Math.round(c.clash! * 100) });
  return c.complete ? t(lang, 'arabic.inside') : t(lang, 'arabic.partial', { count: c.notes });
}

export function arabicFallback(card: ArabicCard, lang: Lang): string {
  return [arabicLine(card.picks, lang), checkLine(card, lang)].filter(Boolean).join(' ');
}
