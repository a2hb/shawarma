// Revenue (/admin/revenue): monthly recurring revenue from the active subscriptions at their real prices, what was new
// and what was lost this month, the one-off sales, and MRR by month.
import { getRevenue, usd } from './adminApi';
import { ColumnChart } from './charts';
import { ErrorLine, How, PageHead, Panel, Stat, Stats, Th, plural, useLoad, type OnError } from './ui';

const monthName = (key: string) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });

export function Revenue(props: { onError: OnError }) {
  const [r, error] = useLoad(getRevenue, props.onError);
  return (
    <section className="admin-section">
      <PageHead title="Revenue" sub="Money coming in each month." />
      <ErrorLine error={error} />
      {r && <>
        <Stats>
          <Stat label="MRR" value={usd(r.mrrUsd)} note={plural(r.paying, 'paying subscription', 'paying subscriptions')} tip="Monthly recurring revenue: every charged subscription, a yearly one divided by 12" />
          <Stat label="New this month" value={usd(r.newThisMonth.usd)} note={plural(r.newThisMonth.count, 'new subscription', 'new subscriptions')} />
          <Stat label="Lost this month" value={usd(r.lostThisMonth.usd)} note={`${r.lostThisMonth.count} churned`} />
          <Stat label="One-off sales" value={usd(r.oneOff.usd)} note={`${plural(r.oneOff.topUps.count, 'top-up', 'top-ups')} · ${plural(r.oneOff.tracks.count, 'single track', 'single tracks')}`} />
        </Stats>
        <Panel title="MRR by month" meta="at each month’s end">
          <ColumnChart label="MRR at the end of each month, last 6 months" format={usd} empty="No revenue yet."
            columns={r.months.map((m) => ({ key: m.month, label: monthName(m.month), values: [m.mrrUsd] }))} />
          <div className="adm-scroll"><table className="admin-table adm-compact">
            <thead><tr><th>Month</th><Th num>MRR</Th><Th num tip="Subscriptions that started paying">New</Th><Th num tip="Subscriptions that ended">Lost</Th><Th num>Net</Th></tr></thead>
            <tbody>{[...r.months].reverse().map((m) => (
              <tr key={m.month}><td>{monthName(m.month)}</td><td className="num">{usd(m.mrrUsd)}</td><td className="num">{usd(m.newUsd)}</td><td className="num">{usd(m.lostUsd)}</td><td className="num">{usd(m.newUsd - m.lostUsd)}</td></tr>
            ))}</tbody>
          </table></div>
        </Panel>
      </>}
      <How label="How this is counted">
        <p>MRR counts every subscription that is charged: paying, cancelling (it pays to the period’s end) and past due. A trial counts once it is paid. Each is priced at what Polar charges it: a yearly price divided by 12, riyals at 3.75 to the dollar.</p>
        <p>New is a trial that turned into a payment; lost is a subscription that ended. Earlier months are worked back from today’s MRR with those two, because the server keeps no history of past MRR. A subscription bought without a trial is in MRR, but not in “New”.</p>
        <p>One-off sales are top-ups and single tracks paid this month, refunds left out. Our own accounts are left out of every number.</p>
      </How>
    </section>
  );
}
