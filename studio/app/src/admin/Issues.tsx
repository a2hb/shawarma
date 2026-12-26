// Issues (/admin/issues): what users struggle with (GET /api/admin/issues, server operator/issues.ts): unhappy messages
// as the router read them and why, failed and undone changes, the pages' own checks (two sounds at once, rage taps) and
// "Report this problem" reports. Sounds people asked for are on Unmet requests. Nobody is named.
import { useState } from 'react';
import { getIssues } from './adminApi';
import { EmptyRow, ErrorLine, How, PageHead, Panel, Stat, Stats, Tabs, Th, dateTimeShort, useLoad, type OnError } from './ui';

export const ISSUE_NAMES: Record<string, string> = {
  wrong_result: 'Said it was wrong', angry: 'Angry (swearing, shouting)', not_heard: 'No audible change', missing_sound: 'A sound is missing',
  broken: 'Something broke', slow: 'Too slow', confused: 'Confused', unknown: 'Unhappy, no reason given',
};

export function Issues(props: { onError: OnError }) {
  const [r, error] = useLoad(() => getIssues(30), props.onError);
  const [view, setView] = useState<'why' | 'checks' | 'reports'>('reports');
  if (!r) return <section className="admin-section"><PageHead title="Issues" sub="What people struggle with, last 30 days." /><ErrorLine error={error} /></section>;
  const f = r.frustration;
  const share = f.turns ? Math.round((f.unhappy / f.turns) * 100) : 0;
  return (
    <section className="admin-section">
      <PageHead title="Issues" sub="What people struggle with, last 30 days." />
      <Stats>
        <Stat label="Unhappy messages" value={`${share}%`} note={`${f.unhappy} of ${f.turns}, from ${f.people} ${f.people === 1 ? 'person' : 'people'}`} tip="Chat messages the router read as unhappy" />
        <Stat label="Failed replies" value={f.failedReplies} />
        <Stat label="Changes undone" value={f.rejectedChanges} note={`of ${f.rejectedChanges + f.acceptedChanges}`} />
        <Stat label="Problem reports" value={r.reports.length} note="“Report this problem”" />
      </Stats>
      <Tabs label="Issue views" value={view} onChange={setView} tabs={[
        { key: 'reports', label: 'Reports', count: r.reports.length }, { key: 'why', label: 'Why unhappy' }, { key: 'checks', label: 'Page checks', count: r.pageChecks.length },
      ]} />
      {view === 'reports' && (
        <Panel>
          <div className="adm-scroll"><table className="admin-table adm-wrap">
            <thead><tr><th>When</th><th>What they wrote</th></tr></thead>
            <tbody>
              {r.reports.map((x, i) => <tr key={i}><td className="adm-nowrap">{dateTimeShort(x.at)}</td><td className="adm-pre">{x.text}</td></tr>)}
              {r.reports.length === 0 && <EmptyRow cols={2}>No reports.</EmptyRow>}
            </tbody>
          </table></div>
        </Panel>
      )}
      {view === 'why' && (
        <Panel>
          <div className="adm-scroll"><table className="admin-table">
            <thead><tr><th>Reason</th><Th num>Messages</Th></tr></thead>
            <tbody>
              {Object.entries(f.byIssue).map(([k, n]) => <tr key={k}><td>{ISSUE_NAMES[k] ?? k.replace(/_/g, ' ')}</td><td className="num">{n}</td></tr>)}
              <tr><td>Asked again</td><td className="num">{f.repeats}</td></tr>
              <tr><td>Undid the last change</td><td className="num">{f.undone}</td></tr>
              <tr><td>Tracks with 2+ unhappy messages</td><td className="num">{f.songsWithSeveral}</td></tr>
            </tbody>
          </table></div>
        </Panel>
      )}
      {view === 'checks' && (
        <Panel>
          <div className="adm-scroll"><table className="admin-table adm-wrap">
            <thead><tr><th>What happened</th><Th num>Times</Th><th>Last</th></tr></thead>
            <tbody>
              {r.pageChecks.map((p) => <tr key={p.fingerprint}><td>{p.message}</td><td className="num">{p.count}</td><td className="adm-nowrap">{dateTimeShort(p.lastSeen)}</td></tr>)}
              {r.pageChecks.length === 0 && <EmptyRow cols={3}>No page problems reported.</EmptyRow>}
            </tbody>
          </table></div>
        </Panel>
      )}
      <How>
        <p>The router reads each chat message for signs that the person is unhappy, and why; no message text is kept. Page checks are problems the public pages notice by themselves (two sounds at once, rage taps). Sounds people asked for that the library lacks are on Unmet requests.</p>
      </How>
    </section>
  );
}
