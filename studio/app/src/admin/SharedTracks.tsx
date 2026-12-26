// Shared tracks (/admin/shared-tracks): every shared track, reported ones first; take one down (its page goes away and it
// can't be shared again), or only a friend's version that was reported. Under them the game table boards shared by a link.
import { date, getBoards, getShares, takeDownBoard, takeDownShare, takeDownVersion, type AdminBoard, type AdminShare } from './adminApi';
import { EmptyRow, ErrorLine, How, PageHead, Panel, Pill, Stat, Stats, Th, useLoad, type OnError } from './ui';

export function SharedTracks(props: { onError: OnError }) {
  const [list, error, setList] = useLoad(getShares, props.onError);
  const fail = (e: unknown) => props.onError(e, () => {});
  const toggle = (s: AdminShare) => {
    if (!s.takenDown && !window.confirm(`Take down "${s.name}" by ${s.ownerEmail}? Its page goes away and it can't be shared again.`)) return;
    takeDownShare(s.id, !s.takenDown).then(setList, fail);
  };
  const dropVersion = (s: AdminShare) => {
    if (!s.reportedVersion || !window.confirm(`Take down the reported friend's version of "${s.name}"? The maker's track stays.`)) return;
    takeDownVersion(s.reportedVersion).then(setList, fail);
  };
  const rows = list ?? [];
  return (
    <section className="admin-section">
      <PageHead title="Shared tracks" sub="Tracks people shared with a link. Reported ones come first." />
      <ErrorLine error={error} />
      {list && (
        <Stats>
          <Stat label="Shared" value={rows.filter((s) => s.live).length} note="live now" />
          <Stat label="Plays" value={rows.reduce((t, s) => t + s.plays, 0)} note="all shared tracks" />
          <Stat label="Remixes" value={rows.reduce((t, s) => t + s.remixes, 0)} />
          <Stat label="Reported" value={rows.filter((s) => s.reports > 0 && !s.takenDown).length} note="not taken down" />
        </Stats>
      )}
      {list && (
        <Panel>
          <div className="adm-scroll"><table className="admin-table adm-stack adm-shares">
            <thead><tr><th>Track</th><th>Owner</th><Th num>Plays</Th><Th num>Remixes</Th><Th num tip="Times someone reported it">Reports</Th><th>Shared</th><th /></tr></thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id}>
                  <td>
                    {s.live ? <a href={`/s/${s.id}`} target="_blank" rel="noopener">{s.name}</a> : s.name}{s.maker ? ` (${s.maker})` : ''}{' '}
                    {s.takenDown ? <Pill tone="err">Taken down</Pill> : !s.live ? <Pill tone="muted">Stopped</Pill> : null}
                    {s.lastReport && <div className="adm-dim">Reported: “{s.lastReport}”</div>}
                  </td>
                  <td>{s.ownerEmail}</td><td className="num" data-label="Plays">{s.plays}</td><td className="num" data-label="Remixes">{s.remixes}</td>
                  <td className="num" data-label="Reports">{s.reports}</td>
                  <td>{date(s.createdAt)}</td>
                  <td className="adm-right"><span className="adm-actions">
                    {s.reportedVersion && s.live && <><a className="btn btn-ghost btn-sm" href={`/s/${s.id}/v/${s.reportedVersion}`} target="_blank" rel="noopener">Reported version</a>
                      <button type="button" className="btn btn-outline btn-sm danger" onClick={() => dropVersion(s)}>Take version down</button></>}
                    <button type="button" className={`btn btn-outline btn-sm${s.takenDown ? '' : ' danger'}`} onClick={() => toggle(s)}>{s.takenDown ? 'Restore' : 'Take down'}</button>
                  </span></td>
                </tr>
              ))}
              {rows.length === 0 && <EmptyRow cols={7}>No shared tracks yet.</EmptyRow>}
            </tbody>
          </table></div>
        </Panel>
      )}
      <Boards onError={props.onError} />
      <How>
        <p>Take down hides the track’s page at once, and its owner can’t share it again. Restore brings it back. A friend’s version that was reported can be taken down alone: the maker’s track stays.</p>
      </How>
    </section>
  );
}

function Boards(props: { onError: OnError }) {
  const [list, error, setList] = useLoad(getBoards, props.onError);
  const fail = (e: unknown) => props.onError(e, () => {});
  const toggle = (b: AdminBoard) => {
    if (!b.takenDown && !window.confirm(`Take down the board "${b.name}"? Its link stops and the same board can't be shared again.`)) return;
    takeDownBoard(b.id, !b.takenDown).then(setList, fail);
  };
  return (
    <>
      <ErrorLine error={error} />
      {list && (
        <Panel title="Shared boards">
          <div className="adm-scroll"><table className="admin-table adm-stack adm-shares">
            <thead><tr><th>Board</th><th>Owner</th><Th num>Copies</Th><Th num tip="Times someone reported it">Reports</Th><th>Shared</th><th /></tr></thead>
            <tbody>
              {list.map((b) => (
                <tr key={b.id}>
                  <td>
                    {b.takenDown ? b.name || 'Removed by its owner' : <a href={`/table/b/${b.id}`} target="_blank" rel="noopener">{b.name || 'No name'}</a>}{' '}
                    {b.takenDown && <Pill tone="err">Taken down</Pill>}
                    {b.words.length > 0 && <div className="adm-dim">{b.words.join(', ')}</div>}
                    {b.lastReport && <div className="adm-dim">Reported: “{b.lastReport}”</div>}
                  </td>
                  <td>{b.ownerEmail ?? 'No account'}</td><td className="num" data-label="Copies">{b.copies}</td><td className="num" data-label="Reports">{b.reports}</td><td>{date(b.createdAt)}</td>
                  <td className="adm-right"><button type="button" className={`btn btn-outline btn-sm${b.takenDown ? '' : ' danger'}`} onClick={() => toggle(b)}>{b.takenDown ? 'Restore' : 'Take down'}</button></td>
                </tr>
              ))}
              {list.length === 0 && <EmptyRow cols={6}>No shared boards yet.</EmptyRow>}
            </tbody>
          </table></div>
        </Panel>
      )}
    </>
  );
}
