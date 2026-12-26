// Unmet requests (/admin/unmet): what people asked for that Shawarma can't do yet: a voice (singing, humming, sung
// words, rap) from the chat log (operator/voiceAsks.ts), and sounds the library lacks (operator/issues.ts). Count cards
// first, then one table per kind. Sound ids are never shown: soundName says them in words.
import { useState } from 'react';
import { getIssues, getWeek2, type IssuesReport, type Week2Report } from './adminApi';
import { ASK_NAMES, askOutcome } from './Week2';
import { EmptyRow, ErrorLine, How, PageHead, Panel, Stat, Stats, Tabs, Th, day, useLoad, type LinkTo, type OnError } from './ui';
import { soundName, soundNames } from './words';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function UnmetView(props: { asks: Week2Report['asks']; gaps: IssuesReport['soundGaps']; Link: LinkTo; view?: 'voice' | 'sounds'; onView?(v: 'voice' | 'sounds'): void }) {
  const { asks, gaps, Link } = props;
  const view = props.view ?? 'voice';
  const byKind = Object.entries(asks.reduce<Record<string, number>>((t, a) => ({ ...t, [a.kind]: (t[a.kind] ?? 0) + 1 }), {}));
  const people = new Set(asks.map((a) => a.userId)).size;
  return (
    <>
      <Stats>
        <Stat label="Asked for a voice" value={asks.length} note={byKind.length ? byKind.map(([k, n]) => `${ASK_NAMES[k as keyof typeof ASK_NAMES] ?? k} ${n}`).join(' · ') : 'nobody yet'} />
        <Stat label="Asked for a sound we lack" value={gaps.reduce((t, g) => t + g.asks, 0)} note={`${gaps.length} different ${gaps.length === 1 ? 'sound' : 'sounds'}`} />
        <Stat label="People asking for a voice" value={people} />
      </Stats>
      <Tabs label="Unmet requests" value={view} onChange={(v) => props.onView?.(v)} tabs={[{ key: 'voice', label: 'Voice', count: asks.length }, { key: 'sounds', label: 'Sounds', count: gaps.length }]} />
      {view === 'voice' && (
        <Panel>
          <div className="adm-scroll"><table className="admin-table">
            <thead><tr><th>Date</th><th>Asked for</th><Th tip="How Shawarma's reply ended">What happened</Th><th /></tr></thead>
            <tbody>
              {asks.map((a, i) => (
                <tr key={i}>
                  <td>{day(a.at)}</td>
                  <td>{cap(ASK_NAMES[a.kind] ?? a.kind)}</td>
                  <td className="adm-dim">{askOutcome(a.outcome, a.usedInstead)}</td>
                  <td className="adm-right"><span className="adm-actions"><Link className="btn btn-outline btn-sm" to={`/admin/users/${encodeURIComponent(a.userId)}`}>Open person</Link></span></td>
                </tr>
              ))}
              {asks.length === 0 && <EmptyRow cols={4}>Nobody has asked for a voice.</EmptyRow>}
            </tbody>
          </table></div>
        </Panel>
      )}
      {view === 'sounds' && (
        <Panel>
          <div className="adm-scroll"><table className="admin-table">
            <thead><tr><th>Sound</th><Th num>People</Th><Th num>Asks</Th><Th tip="What Shawarma played in its place">Played instead</Th></tr></thead>
            <tbody>
              {gaps.map((g) => (
                <tr key={`${g.kind}:${g.sound}`}>
                  <td>{cap(soundName(g.sound))}{g.kind === 'effect' ? ' (effect)' : ''}</td>
                  <td className="num">{g.people}</td><td className="num">{g.asks}</td>
                  <td className="adm-dim">{g.usedInstead.length ? cap(soundNames(g.usedInstead)) : 'Nothing'}</td>
                </tr>
              ))}
              {gaps.length === 0 && <EmptyRow cols={4}>No missing sounds asked for.</EmptyRow>}
            </tbody>
          </table></div>
        </Panel>
      )}
    </>
  );
}

export function Unmet(props: { onError: OnError; Link: LinkTo }) {
  const [w, error] = useLoad(getWeek2, props.onError);
  const [issues, error2] = useLoad(() => getIssues(30), props.onError);
  const [view, setView] = useState<'voice' | 'sounds'>('voice');
  return (
    <section className="admin-section">
      <PageHead title="Unmet requests" sub="What people asked for that Shawarma can't do yet. Use it to pick what to build." />
      <ErrorLine error={error ?? error2} />
      {w && issues && <UnmetView asks={w.asks} gaps={issues.soundGaps} Link={props.Link} view={view} onView={setView} />}
      <How label="How this is counted">
        <p>Voice: every chat message that asks for singing, humming, rap or sung words, since the log began; no message text is kept. “What happened” is read from how the reply ended.</p>
        <p>Sounds: sounds people named in the last 30 days that the library does not have. A sound leaves this list once the library has it.</p>
      </How>
    </section>
  );
}
