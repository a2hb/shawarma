// Overview (/admin/overview): how Shawarma is doing: users, paying, week-2 retention, the AI cost this month against the
// limit; the latest of what it did by itself (the Activity page's list); sign-ups per day. Each card reads its own
// endpoint, so one slow report never blanks the page.
import { getActivity, getFunnel, getIssues, getSpend, getWeek2, listUsers, type ActivityItem } from './adminApi';
import { RESULT_WORDS, TYPE_WORDS } from './Activity';
import { ColumnChart } from './charts';
import { headline } from './Retention';
import { EmptyRow, Panel, Pill, Stat, Stats, PageHead, dateTimeShort, dollars, plural, useLoad, type LinkTo, type OnError } from './ui';

const quiet: OnError = () => {};

export function Latest({ items }: { items: ActivityItem[] }) {
  return (
    <table className="admin-table adm-wrap adm-latest">
      <tbody>
        {items.map((x) => (
          <tr key={x.id}>
            <td className="adm-pill-col"><Pill tone={RESULT_WORDS[x.result][1]}>{RESULT_WORDS[x.result][0]}</Pill></td>
            <td>{x.title}<div className="adm-dim">{TYPE_WORDS[x.type]}</div></td>
            <td className="adm-right adm-dim adm-nowrap">{dateTimeShort(x.at)}</td>
          </tr>
        ))}
        {items.length === 0 && <EmptyRow cols={3}>Nothing yet.</EmptyRow>}
      </tbody>
    </table>
  );
}

export function Overview(props: { onError: OnError; Link: LinkTo }) {
  const [users] = useLoad(() => listUsers(''), props.onError);
  const [week2] = useLoad(getWeek2, quiet);
  const [spend] = useLoad(getSpend, quiet);
  const [activity] = useLoad(getActivity, quiet);
  const [issues] = useLoad(() => getIssues(7), quiet);
  const [funnel] = useLoad(() => getFunnel(30), quiet);
  const plan = users?.counts.plan;
  const paying = plan ? (plan.pro ?? 0) + (plan.studio ?? 0) + (plan.cancelling ?? 0) + (plan.past_due ?? 0) : null;
  const h = week2 ? headline(week2) : null;
  const m = spend?.month;
  return (
    <section className="admin-section">
      <PageHead title="Overview" sub="How Shawarma is doing." />
      <Stats>
        <Stat label="Users" value={plan?.all ?? '–'} note={users ? `${users.counts.signed['7'] ?? 0} new this week` : ' '} testId="ov-users" />
        <Stat label="Paying" value={paying ?? '–'} note={plan ? `${plan.comp ?? 0} on free Pro (comp)` : ' '} />
        <Stat label="Week-2 retention" value={h?.value ?? '–'} note={h?.note ?? ' '} tone="goal" tip="People who made or changed a track on days 7 to 13 after signing up" />
        <Stat label="AI cost this month" value={m ? dollars(m.spentUsd) : '–'} note={m ? `of ${dollars(m.limitUsd)} limit` : ' '} />
      </Stats>
      <div className="adm-grid2">
        <Panel title="Activity" meta={<props.Link to="/admin/activity">All</props.Link>}>
          <Latest items={(activity?.items ?? []).slice(0, 6)} />
          {issues && issues.reports.length > 0 && <p className="adm-more-link"><props.Link to="/admin/issues">{plural(issues.reports.length, 'problem report', 'problem reports')} this week</props.Link></p>}
        </Panel>
        <Panel title="Sign-ups" meta="last 30 days">
          {funnel ? (
            <ColumnChart label="Sign-ups per day, last 30 days" format={String} empty="No sign-ups in the last 30 days."
              columns={(funnel.daily ?? []).map((d) => ({ key: d.day, label: d.day.slice(5), values: [d.signup] }))} />
          ) : <p className="adm-empty">Loading…</p>}
        </Panel>
      </div>
    </section>
  );
}
