// Audit log (/admin/audit-log): every admin action, newest first: when, who, what, and to whom.
import { ACTION_NAMES, dateTime, getAuditLog, usd, type AuditLogRow } from './adminApi';
import { EmptyRow, ErrorLine, How, PageHead, Panel, Stat, Stats, useLoad, type LinkTo, type OnError } from './ui';

/** The few details worth a word (a comp's end, a reason, a budget's amount); never ids. */
export function auditDetail(a: Pick<AuditLogRow, 'action' | 'detail'>): string {
  const d = a.detail;
  const parts: string[] = [];
  if (typeof d.until === 'string') parts.push(`until ${d.until.slice(0, 10)}`);
  if (typeof d.reason === 'string' && d.reason) parts.push(`“${d.reason}”`);
  if (typeof d.pool === 'string') parts.push(String(d.pool));
  if (typeof d.dailyUsd === 'number') parts.push(`${usd(d.dailyUsd)} a day`);
  if (typeof d.extraUsd === 'number') parts.push(`+${usd(d.extraUsd)} a day`);
  if (typeof d.spentBeforeUsd === 'number') parts.push(`${usd(d.spentBeforeUsd)} used before`);
  if (typeof d.en === 'string') parts.push(`“${d.en}”`);
  // a setting (Settings page): its key, old -> new
  if (typeof d.key === 'string' && 'new' in d) parts.push(`${d.key}: ${JSON.stringify(d.old)} → ${JSON.stringify(d.new)}`);
  return parts.join(', ');
}

export function AuditLog(props: { onError: OnError; Link: LinkTo }) {
  const [rows, error] = useLoad(getAuditLog, props.onError);
  const { Link } = props;
  const week = rows?.filter((a) => Date.now() - Date.parse(a.at) < 7 * 864e5).length ?? 0;
  return (
    <section className="admin-section">
      <PageHead title="Audit log" sub="Every change an admin made, newest first." />
      <ErrorLine error={error} />
      {rows && <>
        <Stats>
          <Stat label="Last 7 days" value={week} note="admin actions" />
          <Stat label="Shown" value={rows.length} note="the latest 200" />
          <Stat label="Admins" value={new Set(rows.map((a) => a.by)).size} note="who made them" />
        </Stats>
        <Panel>
          <div className="adm-scroll"><table className="admin-table">
            <thead><tr><th>When</th><th>Admin</th><th>Action</th><th>Person</th><th>Details</th></tr></thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <td>{dateTime(a.at)}</td>
                  <td>{a.by}</td>
                  <td>{ACTION_NAMES[a.action] ?? a.action.replace(/_/g, ' ')}</td>
                  <td>{a.target ? <Link to={`/admin/users/${encodeURIComponent(a.target.id)}`}>{a.target.email}</Link> : <span className="adm-dim">–</span>}</td>
                  <td className="adm-dim">{auditDetail(a)}</td>
                </tr>
              ))}
              {rows.length === 0 && <EmptyRow cols={5}>No admin actions yet.</EmptyRow>}
            </tbody>
          </table></div>
        </Panel>
      </>}
      <How>
        <p>Every action on this dashboard that changes something is written here: comps, suspensions, allowance resets, take-downs, budgets and offers. Times are in your own time zone. The log is kept when an account is deleted; the person’s column is then empty.</p>
      </How>
    </section>
  );
}
