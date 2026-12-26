// Payments (/admin/payments): the one-off payments, top-ups and single tracks ("Take this track with you"), newest
// first, with refunds marked. Subscriptions have their own pages (Subscriptions, Revenue).
import { getPayments, money, usd } from './adminApi';
import { EmptyRow, ErrorLine, How, PageHead, Panel, Pill, Stat, Stats, Th, day, useLoad, type LinkTo, type OnError } from './ui';

export function Payments(props: { onError: OnError; Link: LinkTo }) {
  const [r, error] = useLoad(getPayments, props.onError);
  const { Link } = props;
  return (
    <section className="admin-section">
      <PageHead title="Payments" sub="Top-ups and single tracks people paid for once." />
      <ErrorLine error={error} />
      {r && <>
        <Stats>
          <Stat label="Paid" value={usd(r.totals.usd)} note={`${r.totals.count} payments, last ${r.days} days`} />
          <Stat label="Top-ups" value={usd(r.totals.topUpsUsd)} />
          <Stat label="Single tracks" value={usd(r.totals.tracksUsd)} tip="Before tax where it is known; riyals counted at 3.75 to the dollar" />
          <Stat label="Refunded" value={r.totals.refunded} note="not counted above" />
        </Stats>
        <Panel>
          <div className="adm-scroll"><table className="admin-table">
            <thead><tr><th>Date</th><th>Person</th><th>What</th><Th num tip="As charged, before tax where it is known">Amount</Th><th /></tr></thead>
            <tbody>
              {r.rows.map((p, i) => (
                <tr key={i}>
                  <td>{day(p.at)}</td>
                  <td><Link to={`/admin/users/${encodeURIComponent(p.userId)}`}>{p.email}</Link></td>
                  <td>{p.kind === 'topup' ? (/^\d/.test(p.what) ? `$${p.what} top-up` : `${p.what} pass`) : `Track: ${p.what || 'untitled'}`}</td>
                  <td className="num">{money(p.currency, p.amount)}</td>
                  <td>{p.refunded && <Pill tone="err">Refunded</Pill>}</td>
                </tr>
              ))}
              {r.rows.length === 0 && <EmptyRow cols={5}>No payments in the last {r.days} days.</EmptyRow>}
            </tbody>
          </table></div>
        </Panel>
      </>}
      <How>
        <p>Polar takes the payments; this page reads what the server keeps of them. Our own accounts are left out. A track paid for in riyals shows in riyals, and counts in the dollar totals at 3.75 riyals to the dollar.</p>
      </How>
    </section>
  );
}
