// Activity (/admin/activity): what Shawarma did by itself, newest first, with the result and the reason. Read only:
// nothing here waits for an answer. The list is the server's (server/src/operator/activity.ts); this file only words
// it.
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getRuntime } from '../runtime/client';
import {
  getActivity, getDailyReport, getLibraryReport, precheckActivity, undoActivity,
  type ActivityItem, type ActivityReport, type ActivityResult, type ActivityType, type DailyReport, type LibraryReport,
} from './adminApi';
import { machineLine, stopLine } from './Machines';
import { Go } from './nav';
import { dateTimeShort, EmptyRow, ErrorLine, How, PageHead, Panel, Pill, Tabs, type LinkTo, type OnError, type Tone } from './ui';

export const TYPE_WORDS: Record<ActivityType, string> = { daily: 'Daily track', library: 'Library', pack: 'Loop pack' };
export const RESULT_WORDS: Record<ActivityResult, [string, Tone]> = {
  published: ['Published', 'ok'], passed: ['Passed', 'info'], dropped: ['Dropped', 'muted'],
  off: ['Taken off', 'warn'],
};
type View = 'all' | ActivityType;
const VIEWS: View[] = ['all', 'daily', 'library', 'pack'];
export const viewFromSearch = (search: string): View => {
  const t = new URLSearchParams(search).get('type');
  return (VIEWS as string[]).includes(t ?? '') ? t as View : 'all';
};
/** "Wed 12" for the strip. */
const stripDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' });

/** The row's undo: at once, or after one line that says why (kept with it). */
function Undo(props: { label: string; name: string; needsReason: boolean; busy: boolean; onGo(reason: string | null): void }) {
  const [asking, setAsking] = useState(false);
  const [why, setWhy] = useState('');
  if (!asking) return <button type="button" className="btn btn-ghost btn-sm" disabled={props.busy} onClick={() => (props.needsReason ? setAsking(true) : props.onGo(null))}>{props.label}</button>;
  return (
    <form className="adm-actions adm-reason" onSubmit={(e) => { e.preventDefault(); if (why.trim().length >= 2) { props.onGo(why.trim()); setAsking(false); setWhy(''); } }}>
      <input autoFocus type="text" maxLength={200} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Why? One line" aria-label={`Why: ${props.label}, ${props.name}`} />
      <button type="submit" className="btn btn-outline btn-sm danger" disabled={props.busy || why.trim().length < 2}>{props.label}</button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAsking(false)}>Cancel</button>
    </form>
  );
}

function PlayButton({ playing, name, onClick }: { playing: boolean; name: string; onClick(): void }) {
  return (
    <button type="button" className="adm-play" onClick={onClick} aria-label={playing ? `Stop ${name}` : `Play ${name}`}>
      {playing
        ? <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="6" width="3.5" height="12" rx="1" /><rect x="13.5" y="6" width="3.5" height="12" rx="1" /></svg>
        : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z" /></svg>}
    </button>
  );
}

export function ActivityTable(props: {
  items: ActivityItem[]; playing: string | null; busy: boolean;
  /** "12 plays, 3 made own", by the item's id. */
  numbers?: ReadonlyMap<string, string>;
  onPlay(item: ActivityItem): void; onUndo(item: ActivityItem, reason: string | null): void;
}) {
  return (
    <div className="adm-scroll"><table className="admin-table adm-wrap adm-stack">
      <thead><tr><th className="adm-play-col" /><th>Type</th><th>What</th><th>Result</th><th>When</th><th className="adm-right">Action</th></tr></thead>
      <tbody>
        {props.items.map((x) => {
          const [label, tone] = RESULT_WORDS[x.result];
          return (
            <tr key={x.id} data-testid={x.id}>
              <td className="cell-play">{x.play && <PlayButton playing={props.playing === x.id} name={x.title} onClick={() => props.onPlay(x)} />}</td>
              <td className="cell-type adm-dim adm-nowrap">{TYPE_WORDS[x.type]}</td>
              <td className="cell-what"><strong>{x.title}</strong>{(x.where || props.numbers?.get(x.id)) && <div className="adm-dim">{[x.where, props.numbers?.get(x.id)].filter(Boolean).join(' · ')}</div>}{x.reason && <div className="adm-dim">{x.reason}</div>}</td>
              <td className="cell-result"><Pill tone={tone}>{label}</Pill></td>
              <td className="cell-when adm-dim adm-nowrap">{dateTimeShort(x.at)}</td>
              <td className="cell-act adm-right"><span className="adm-actions">
                {x.url && <a className="btn btn-ghost btn-sm" href={x.url} target="_blank" rel="noreferrer">View ↗</a>}
                {x.undo && <Undo label={x.undo.label} name={x.title} needsReason={x.undo.reason} busy={props.busy} onGo={(why) => props.onUndo(x, why)} />}
              </span></td>
            </tr>
          );
        })}
        {props.items.length === 0 && <EmptyRow cols={6}>Nothing yet.</EmptyRow>}
      </tbody>
    </table></div>
  );
}

/** Each public track's plays and "Make your own" taps, by the activity item's id. */
export function trackNumbers(daily: DailyReport | null, lib: LibraryReport | null): Map<string, string> {
  const words = (t: { plays: number; makeOwn: number }) => `${t.plays} ${t.plays === 1 ? 'play' : 'plays'}, ${t.makeOwn} made own`;
  return new Map([
    ...(daily?.decided ?? []).filter((t) => t.state === 'passed' && t.day !== null && t.day <= daily!.today).map((t) => [`daily-${t.id}`, words(t)] as const),
    ...[...(lib?.library.decided ?? []), ...(lib?.loops.decided ?? [])].filter((t) => t.state === 'passed').map((t) => [`track-${t.id}`, words(t)] as const),
  ]);
}

export function Activity(props: { search: string; onError: OnError; Link: LinkTo }) {
  const go = useContext(Go);
  const view = viewFromSearch(props.search);
  const [r, setR] = useState<ActivityReport | null>(null);
  const [daily, setDaily] = useState<DailyReport | null>(null);
  const [lib, setLib] = useState<LibraryReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  const want = useRef<string | null>(null);
  const fail = (e: unknown) => props.onError(e, setError);
  // the machines' numbers are extra: without them the list still shows
  const load = () => {
    getDailyReport().then(setDaily, () => {});
    getLibraryReport().then(setLib, () => {});
    return getActivity().then(setR, fail);
  };
  useEffect(() => { void load(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const rt = getRuntime();
    void rt.forSong('admin-daily');
    const offs = [rt.on('started', () => setPlaying(want.current)), rt.on('stopped', () => setPlaying(null))];
    return () => { offs.forEach((o) => o()); void rt.request({ type: 'stop' }).catch(() => undefined); };
  }, []);
  const numbers = useMemo(() => trackNumbers(daily, lib), [daily, lib]);

  const play = async (x: ActivityItem) => {
    const rt = getRuntime();
    if (!x.play) return;
    if (playing === x.id) { await rt.request({ type: 'stop' }).catch(() => undefined); return; }
    want.current = x.id;
    rt.setPrecheck(precheckActivity(x.play));
    try { await rt.request({ type: 'play', code: x.play.code }); setPlaying(x.id); } catch (e) { setError(`Could not play it: ${(e as Error).message}`); }
  };
  const act = (run: () => Promise<unknown>) => { setBusy(true); setError(null); run().then(load, fail).finally(() => setBusy(false)); };
  const items = (r?.items ?? []).filter((x) => view === 'all' || x.type === view);
  return (
    <section className="admin-section">
      <PageHead title="Activity" sub="What Shawarma did by itself. Nothing here waits for you."></PageHead>
      <ErrorLine error={error} />
      <Tabs label="Type" value={view} onChange={(v) => go(`/admin/activity${v === 'all' ? '' : `?type=${v}`}`, true)}
        tabs={VIEWS.map((k) => ({ key: k, label: k === 'all' ? 'All' : TYPE_WORDS[k] }))} />
      {r && <Panel label="Activity"><ActivityTable items={items} playing={playing} busy={busy} numbers={numbers} onPlay={play} onUndo={(x, why) => act(() => undoActivity(x.undo!.path, why))} /></Panel>}
      {view === 'daily' && daily && (
        <Panel title="Coming up on /daily" meta={<a href="/daily" target="_blank" rel="noopener">View live ↗</a>}>
          <ol className="adm-strip" aria-label="The next 7 days on /daily">
            {daily.calendar.map((d) => (
              <li key={d.day} className={d.track ? 'is-set' : undefined}>
                <span className="adm-dim">{d.day === daily.today ? 'Today' : stripDay(d.day)}</span>
                <strong>{d.track ? d.track.title : '—'}</strong>
              </li>
            ))}
          </ol>
        </Panel>
      )}
      <How>
        <p>Automatic checks decide. What passes is published; what fails is dropped, with the reason.</p>
        {daily && <p data-testid="daily-machine">{machineLine('daily', daily)}</p>}
        {daily && <p data-testid="daily-stop">{stopLine(daily.stopRule)}</p>}
        {lib && <p data-testid="library-machine">{machineLine('library', lib.library)} A page is public from {lib.library.minTracks} tracks.</p>}
        {lib && <p data-testid="loop-machine">{machineLine('loop', lib.loops)} A pack is public with its 8 loops.</p>}
      </How>
    </section>
  );
}
