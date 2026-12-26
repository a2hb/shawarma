// Retention (/admin/retention): of the people who signed up each week, how many came back. The headline is week-2
// retention (did something on days 7 to 13 after sign-up), then the cohort grid with short labels; how each number is
// counted is folded at the foot. Every number comes from /api/admin/week2 (server/src/operator/week2.ts).
import { getWeek2, type Week2Report, type Week2Row } from './adminApi';
import { weekLabel } from './Week2';
import { ErrorLine, How, PageHead, Panel, Stat, Stats, Th, useLoad, type OnError } from './ui';

const pctOf = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : '–');
const secs = (ms: number) => `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;

/** The headline: the newest sign-up week whose days 7 to 13 are over for everyone, else the weeks before the log began. */
export function headline(r: Week2Report): { value: string; note: string } {
  const c = r.cards.newestFull ?? (r.cards.baseline.full ? { ...r.cards.baseline, key: 'baseline' } : null);
  if (!c || !c.full) return { value: '–', note: 'no full cohort yet' };
  return { value: pctOf(c.worked, c.full), note: `${c.worked} of ${c.full} came back on days 7–13` };
}

/** Back on days 1 to 6, of the cohorts whose six days are over for everyone. */
export function weekOne(rows: Week2Row[]): { value: string; note: string } {
  const done = rows.filter((x) => x.signups > 0 && x.cameBack.open === 0);
  const people = done.reduce((t, x) => t + x.signups, 0);
  const back = done.reduce((t, x) => t + x.cameBack.people, 0);
  return people ? { value: pctOf(back, people), note: `${back} of ${people} came back on days 1–6` } : { value: '–', note: 'no full cohort yet' };
}

/** One grid cell: the share of the cohort, its count on hover, the shade by share; "open" while days are still running. */
export interface Cell { text: string; tip: string; heat: number | null }
export function cell(n: number, of: number, open = false): Cell {
  if (!of) return { text: '–', tip: 'no sign-ups', heat: null };
  if (open && n === 0) return { text: 'open', tip: 'these days are not over yet', heat: null };
  return { text: `${Math.round((n / of) * 100)}%`, tip: `${n} of ${of}${open ? ', so far' : ''}`, heat: n / of };
}

/** A cohort's row: first track, kept a change, back days 1–6, back days 7–13. */
export function cohortCells(x: Week2Row): Cell[] {
  const w = x.week2;
  const goal = w.started === 0 ? cell(0, x.signups, true)
    : w.full > 0 ? { ...cell(w.worked, w.full), tip: `${w.worked} of the ${w.full} whose days 7–13 are over` }
      : cell(w.workedSoFar, x.signups, true);
  return [cell(x.firstRequest, x.signups), cell(x.firstKept, x.signups), cell(x.cameBack.people, x.signups, x.cameBack.open > 0), goal];
}

export function RetentionView({ r }: { r: Week2Report }) {
  const h = headline(r);
  const w1 = weekOne(r.rows);
  const speed = r.speed?.newTracks;
  const ends = r.rows.reduce((t, x) => ({ left: t.left + x.turnEnds.left, limit: t.limit + (x.turnEnds.limit ?? 0), cut: t.cut + x.turnEnds.cut }), { left: 0, limit: 0, cut: 0 });
  const endsAll = ends.left + ends.limit + ends.cut;
  return (
    <>
      <Stats>
        <Stat label="Week-2 retention" value={h.value} note={h.note} tone="goal" tip="The goal: people who made or changed a track on days 7 to 13 after signing up" testId="ret-week2" />
        <Stat label="Week-1 return" value={w1.value} note={w1.note} />
        <Stat label="Time to first sound" value={speed?.heard && speed.firstSoundMedianMs !== null ? secs(speed.firstSoundMedianMs) : '–'} note="median, new tracks" />
        <Stat label="Sign-ups" value={r.cards.signups4w} note="last 4 weeks" />
      </Stats>
      <Panel title="Cohorts" meta="share of each sign-up week">
        <div className="adm-scroll"><table className="admin-table adm-cohort">
          <thead><tr>
            <th>Signed up</th><Th num>People</Th>
            <Th num tip="Sent a first request">First track</Th>
            <Th num tip="Kept a change the chat made">Kept a change</Th>
            <Th num tip="Made or changed a track on days 1 to 6 after sign-up">Back days 1–6</Th>
            <Th num tip="Made or changed a track on days 7 to 13 after sign-up: the goal">Back days 7–13</Th>
          </tr></thead>
          <tbody>{r.rows.map((x) => (
            <tr key={x.key}>
              <td>{weekLabel(x, r.anchor)}</td>
              <td className="num">{x.signups}</td>
              {cohortCells(x).map((c, i) => (
                <td key={i} className={`num adm-heat${c.heat === null ? ' is-none' : ''}${i === 3 ? ' is-goal' : ''}`} title={c.tip}
                  style={c.heat === null ? undefined : { ['--heat' as string]: String(Math.round(c.heat * 100)) + '%' }}>{c.text}</td>
              ))}
            </tr>
          ))}</tbody>
        </table></div>
      </Panel>
      {endsAll > 0 && (
        <Panel title="Why chats ended" meta="these cohorts">
          <table className="admin-table adm-compact">
            <tbody>
              <tr><td>Got a reply, then left</td><td className="num">{pctOf(ends.left, endsAll)}</td></tr>
              <tr><td>Out of free changes</td><td className="num">{pctOf(ends.limit, endsAll)}</td></tr>
              <tr><td>The reply broke</td><td className="num">{pctOf(ends.cut, endsAll)}</td></tr>
            </tbody>
          </table>
        </Panel>
      )}
    </>
  );
}

export function Retention(props: { onError: OnError }) {
  const [r, error] = useLoad(getWeek2, props.onError);
  return (
    <section className="admin-section">
      <PageHead title="Retention" sub="Of the people who signed up each week, how many came back." />
      <ErrorLine error={error} />
      {r && <RetentionView r={r} />}
      <How label="How this is counted">
        <p>Each cohort is the people who signed up in one UTC week; “Before …” is everyone from before the log began. A person’s days count from their own sign-up time: day 0 is the first 24 hours, days 7 to 13 are the second week.</p>
        <p>“Came back” means they made or changed a track: a request sent, a change kept, or a track started. A cell says “open” while its days are not over for anyone yet; hover a cell for its count.</p>
        {r && <p>The limit card was shown to {r.limitCard.shown} {r.limitCard.shown === 1 ? 'person' : 'people'}; {r.limitCard.upgradeTapped} opened the upgrade box.{r.shared ? ` ${r.shared.people} of the ${r.shared.kept} who kept a change shared a track.` : ''}</p>}
        <p>Our own accounts are left out. Emails and push, asks for a voice and this week’s idea have their own pages: Emails and push, Unmet requests, Approvals.</p>
      </How>
    </section>
  );
}
