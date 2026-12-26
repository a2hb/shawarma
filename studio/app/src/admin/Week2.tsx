// The words behind Retention, Emails and push, Unmet requests and the week's idea (Approvals): row names, the
// cells' states, what Shawarma did with an ask for a voice, the mail's state, and the owner's field for this week's idea.
// Every number comes from /api/admin/week2 and its neighbours (server/src/operator/week2.ts has the rules).
import { useEffect, useState } from 'react';
import type { ComebackMailReport, SoundTimesGroup, VoiceAskKind, VoiceAskOutcome, Week2Row, WeekIdeasReport, WeekIdeaWords } from './adminApi';
import { soundName } from './words';

const utc = (iso: string) => new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
const dayOf = (d: Date) => d.getUTCDate();
const monthOf = (d: Date) => d.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });
/** "3 Dec" (UTC). */
export const shortDay = (iso: string) => { const d = utc(iso); return `${dayOf(d)} ${monthOf(d)}`; };
/** A row's name: "1 to 7 Dec", "29 Nov to 5 Dec", or "Before 10 Nov" for the baseline (`anchor`: the first counted day). */
export function weekLabel(row: Pick<Week2Row, 'baseline' | 'from' | 'to'>, anchor: string): string {
  if (row.baseline || !row.from) return `Before ${shortDay(anchor)}`;
  const [a, b] = [utc(row.from), utc(row.to)];
  return monthOf(a) === monthOf(b) ? `${dayOf(a)} to ${shortDay(row.to)}` : `${shortDay(row.from)} to ${shortDay(row.to)}`;
}
const share = (n: number, of: number) => `${Math.round((n / of) * 100)}%`;

/** The small label under a row's name: "true baseline", "not started", "open to 13 Dec", or none. */
export function weekBadge(row: Week2Row): string | null {
  if (row.baseline) return 'true baseline';
  if (!row.signups) return null;
  if (row.week2.started === 0) return 'not started';
  if (row.week2.full < row.signups && row.week2.closesAt) return `open to ${shortDay(row.week2.closesAt)}`;
  return null;
}

/** The goal cell: the big "x of y" (null: nothing to show yet) and the line under it. */
export function goalCell(row: Week2Row): { main: string | null; sub: string } {
  const w = row.week2;
  if (!row.signups) return { main: null, sub: 'no sign-ups' };
  if (w.started === 0) return { main: null, sub: w.opensAt ? `from ${shortDay(w.opensAt)}` : '' };
  if (w.full === row.signups) return { main: `${w.worked} of ${w.full}`, sub: share(w.worked, w.full) };
  if (w.full > 0) return { main: `${w.worked} of ${w.full}`, sub: `${share(w.worked, w.full)}, of ${w.full} with a full week 2` };
  return { main: `${w.workedSoFar} of ${row.signups}`, sub: 'so far' };
}

/** The "came back" cell: a count, "days still open" while nobody has finished day 6 and nobody is back, or "-". */
export function cameBackCell(row: Week2Row): string {
  if (!row.signups) return '-';
  if (row.cameBack.people === 0 && row.cameBack.open === row.signups) return 'days still open';
  return row.cameBack.open > 0 ? `${row.cameBack.people} so far` : String(row.cameBack.people);
}

export const ASK_NAMES: Record<VoiceAskKind, string> = { sung_words: 'sung words', rap: 'rapping', humming: 'humming', singing: 'singing', voice: 'a voice' };
/** What Shawarma did with an ask, from how its reply ended (the reply's words are not read); a sound in words, never its id. */
export function askOutcome(outcome: VoiceAskOutcome | null, usedInstead: string): string {
  if (outcome === 'change') return usedInstead ? `Used ${soundName(usedInstead)} instead` : 'Made the change without a voice';
  if (outcome === 'words') return 'Answered in words, changed nothing';
  if (outcome === 'cut') return 'The reply failed';
  if (outcome === 'none') return 'No reply was saved';
  return 'Not known yet';
}

const secs = (ms: number) => `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
/** The legend's words for the times of one kind of reply (new tracks, or changes): medians, and how many were under 10 s. */
export function speedWords(g: SoundTimesGroup): string {
  if (!g.replies || g.finishedMedianMs === null) return 'none yet';
  const first = g.heard && g.firstSoundMedianMs !== null ? `first sound after ${secs(g.firstSoundMedianMs)} (median), under 10 s in ${g.under10s} of ${g.heard}` : 'no first sound measured';
  return `${first}; finished in ${secs(g.finishedMedianMs)} (median, ${g.replies} ${g.replies === 1 ? 'reply' : 'replies'})`;
}

export const MAIL_NAMES = { day1: 'Day 1', day3: 'Day 3', day7: 'Day 7' } as const;
/** The machine's state in a word; `off`: no mail goes out now. */
export function mailState(m: Pick<ComebackMailReport, 'on' | 'mailOn' | 'blocked'>): { label: string; off: boolean } {
  if (m.blocked) return { label: 'held off', off: true };
  if (!m.on) return { label: 'off', off: true };
  return m.mailOn ? { label: 'on', off: false } : { label: 'on, but email is off', off: true };
}
export function mailNote(k: ComebackMailReport['kinds'][number]): string | null {
  if (k.paused) return k.paused === 'complaints' ? 'paused: a spam complaint' : 'paused: unsubscribes above 2%';
  const parts = [
    ...(k.kind === 'day3' && k.withVersion ? [`${k.withVersion} with a new version`] : []),
    ...(k.kind === 'day7' ? ['only to people who opened an earlier mail'] : []),
    ...(k.failed ? [`${k.failed} not sent`] : []),
  ];
  return parts.length ? parts.join(' · ') : null;
}

export function weeklyNote(w: NonNullable<ComebackMailReport['weekly']>): string {
  if (w.paused) return w.paused === 'complaints' ? 'paused: a spam complaint' : 'paused: unsubscribes above 2%';
  if (!w.on) return w.ownSwitch ? 'off with the come-back mails' : 'off: it needs Weekly mail on in Settings too';
  return ['Mondays, to people who used a link or came back', ...(w.failed ? [`${w.failed} not sent`] : [])].join(' · ');
}

// ---- this week's idea: the owner's field (server/src/week/idea.ts) ----

type IdeaWeek = WeekIdeasReport['weeks'][number];
/** "This week, from 16 Nov" / "Next week, from 23 Nov" (the week starts on Monday 00:00 UTC). */
export const weekIdeaLabel = (w: Pick<IdeaWeek, 'from'>, i: number) => `${i === 0 ? 'This week' : 'Next week'}, from ${shortDay(w.from)}`;
/** What people see for an idea: the chip in both languages, and the weekly mail's subject. */
export const ideaPreview = (idea: WeekIdeaWords) => ({ en: `This week: ${idea.en}`, ar: `هالأسبوع: ${idea.ar}`, subject: `This week: ${idea.en}` });

function IdeaRow({ w, i, max, onSave }: { w: IdeaWeek; i: number; max: number; onSave(week: string, idea: WeekIdeaWords): Promise<void> }) {
  const [en, setEn] = useState(w.owner?.en ?? '');
  const [ar, setAr] = useState(w.owner?.ar ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // the stored words came in again (after a save): the boxes show them
  useEffect(() => { setEn(w.owner?.en ?? ''); setAr(w.owner?.ar ?? ''); }, [w.owner?.en, w.owner?.ar]);
  const save = async (idea: WeekIdeaWords) => {
    setBusy(true);
    setError(null);
    try { await onSave(w.week, idea); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  // the preview follows the boxes once both hold words; until then it is what people see now
  const typed = en.trim() && ar.trim() ? { en: en.trim(), ar: ar.trim() } : null;
  const preview = ideaPreview(typed ?? w.shown);
  const id = `week-idea-${w.week}`;
  return (
    <form className="admin-card w2-idea" aria-labelledby={id} onSubmit={(e) => { e.preventDefault(); void save({ en, ar }); }}>
      <p className="w2-idea-head"><strong id={id}>{weekIdeaLabel(w, i)}</strong><span className="admin-badge">{w.owner ? 'Yours' : 'From the list'}</span></p>
      <label>English <input type="text" value={en} maxLength={max} placeholder={w.list.en} onChange={(e) => setEn(e.target.value)} /></label>
      <label>Arabic <input type="text" dir="rtl" lang="ar" value={ar} maxLength={max} placeholder={w.list.ar} onChange={(e) => setAr(e.target.value)} /></label>
      <p className="w2-idea-preview" aria-label="What people see">
        <span className="w2-idea-chip">{preview.en}</span>
        <span className="w2-idea-chip" dir="rtl" lang="ar">{preview.ar}</span>
      </p>
      <p className="w2-idea-actions">
        <button type="submit" className="btn btn-primary" disabled={busy || !en.trim() || !ar.trim()}>Save</button>
        {w.owner && <button type="button" className="btn btn-outline" disabled={busy} onClick={() => void save({ en: '', ar: '' })}>Use the list’s idea</button>}
      </p>
      {error && <p role="alert" className="err-text">{error}</p>}
    </form>
  );
}

/**
 * The owner's field: this week's idea and the next week's, each in English and Arabic, with what people will see.
 * A week left empty takes the next idea of the list in the repo. No AI writes an idea.
 */
export function WeekIdeaField({ r, onSave }: { r: WeekIdeasReport; onSave(week: string, idea: WeekIdeaWords): Promise<void> }) {
  return (
    <>
      <h2>This week’s idea</h2>
      <p className="w2-note">
        One idea a week, the same for everyone: the chip on the welcome-back screen and the question screen, and the weekly mail. It changes on Monday 00:00 UTC.
        Write it so it finishes “This week: …”, in both languages. A week you leave empty takes the next idea of the list.
      </p>
      <div className="w2-ideas">{r.weeks.map((w, i) => <IdeaRow key={w.week} w={w} i={i} max={r.max} onSave={onSave} />)}</div>
    </>
  );
}
