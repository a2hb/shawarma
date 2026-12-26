// Subscriptions (/admin/subscriptions): who pays, who is on a trial, whose payment failed, who is cancelling; one row per
// subscription with what it brings a month and when it renews or ends.
import { useState } from 'react';
import { getSubscriptions, money, usd, type SubState } from './adminApi';
import { EmptyRow, ErrorLine, How, PageHead, Panel, Pill, Stat, Stats, Tabs, Th, day, type LinkTo, type OnError, type Tone, useLoad } from './ui';

export const SUB_WORDS: Record<SubState, { label: string; tone: Tone; next: string }> = {
  paying: { label: 'Paying', tone: 'ok', next: 'Renews' },
  trial: { label: 'Trial', tone: 'info', next: 'Trial ends' },
  past_due: { label: 'Past due', tone: 'err', next: 'Was due' },
  cancelling: { label: 'Cancelling', tone: 'warn', next: 'Ends' },
};

export function Subscriptions(props: { onError: OnError; Link: LinkTo }) {
  const [r, error] = useLoad(getSubscriptions, props.onError);
  const [show, setShow] = useState<SubState | 'all'>('all');
  const { Link } = props;
  const rows = (r?.rows ?? []).filter((x) => show === 'all' || x.state === show);
  return (
    <section className="admin-section">
      <PageHead title="Subscriptions" sub="Everyone on Pro or Studio, and where their subscription stands." />
      <ErrorLine error={error} />
      {r && <>
        <Stats>
          <Stat label="Paying" value={r.counts.paying} note={usd(r.rows.filter((x) => x.state === 'paying').reduce((t, x) => t + x.monthlyUsd, 0)) + ' a month'} />
          <Stat label="Trials" value={r.counts.trial} note="charged when the trial ends" />
          <Stat label="Past due" value={r.counts.past_due} note="a payment failed" />
          <Stat label="Cancelling" value={r.counts.cancelling} note="end at the period’s end" />
        </Stats>
        <Tabs label="Show" value={show} onChange={setShow} tabs={[
          { key: 'all', label: 'All', count: r.rows.length },
          ...(['paying', 'trial', 'past_due', 'cancelling'] as const).map((k) => ({ key: k, label: SUB_WORDS[k].label, count: r.counts[k] })),
        ]} />
        <Panel>
          <div className="adm-scroll"><table className="admin-table adm-facts">
            <thead><tr><th>Person</th><th>Plan</th><th>Status</th><Th num tip="What it brings in a month, in dollars">MRR</Th><Th num tip="What each period costs, as charged">Price</Th><Th tip="When it renews, ends or the trial ends">Next</Th></tr></thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.userId}>
                  <td><Link to={`/admin/users/${encodeURIComponent(x.userId)}`}>{x.email}</Link></td>
                  <td>{x.plan === 'studio' ? 'Studio' : 'Pro'}{x.interval ? `, ${x.interval === 'year' ? 'yearly' : 'monthly'}` : ''}</td>
                  <td><Pill tone={SUB_WORDS[x.state].tone}>{SUB_WORDS[x.state].label}</Pill></td>
                  <td className="num" data-label="MRR">{usd(x.monthlyUsd)}</td>
                  <td className="num" data-label="Price">{x.price ? money(x.price.currency, x.price.amount) : '–'}</td>
                  <td>{x.nextAt ? `${SUB_WORDS[x.state].next} ${day(x.nextAt)}` : '–'}</td>
                </tr>
              ))}
              {rows.length === 0 && <EmptyRow cols={6}>No subscriptions here.</EmptyRow>}
            </tbody>
          </table></div>
        </Panel>
      </>}
      <How>
        <p>Polar runs the subscriptions; this page reads their state as Polar last told the server. Free Pro given by hand is on the Free Pro page, not here. Our own accounts are left out.</p>
        <p>MRR: a monthly price as it is, a yearly one divided by 12, riyals at 3.75 to the dollar. A trial brings nothing until it is charged.</p>
      </How>
    </section>
  );
}
