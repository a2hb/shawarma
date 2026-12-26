// AI spending (/admin/ai-spending): what the AI costs, today and this month against the Anthropic limit; the cost per
// day by model; then tabs: Budgets (the daily budgets and extra money, was the Money tab), Top users, Models, Limits hit.
import { useState } from 'react';
import { capName, getSpend, modelName, ROUTE_NAMES, usd, type SpendReport } from './adminApi';
import { ColumnChart } from './charts';
import { Budgets } from './Money';
import { EmptyRow, ErrorLine, How, PageHead, Panel, Stat, Stats, Tabs, Th, dollars, useLoad, type LinkTo, type OnError } from './ui';

/** Past four models the rest are one "Other" series (four steps of one blue). */
const MAX_SERIES = 4;
type View = 'budgets' | 'users' | 'models' | 'limits';

export function AiSpending(props: { onError: OnError; Link: LinkTo }) {
  const [s, error] = useLoad(getSpend, props.onError);
  const [view, setView] = useState<View>('budgets');
  const m = s?.month;
  return (
    <section className="admin-section">
      <PageHead title="AI spending" sub="What the AI costs, and the daily budgets that keep it in bounds." />
      <ErrorLine error={error} />
      {s && <>
        <Stats>
          <Stat label="Today" value={usd(s.totals.todayUsd)} note="UTC day" />
          <Stat label="Last 7 days" value={usd(s.totals.last7dUsd)} />
          <Stat label="Last 30 days" value={usd(s.totals.last30dUsd)} />
          {m && <Stat label="This month" value={dollars(m.spentUsd)} note={`of ${dollars(m.limitUsd)} limit · on track for ${dollars(m.forecastUsd)}`}
            tip="The Anthropic monthly limit (Settings, Budgets), and where this month's pace ends" />}
        </Stats>
        {s.daily && <SpendChart s={s} />}
      </>}
      <Tabs label="AI spending views" value={view} onChange={setView}
        tabs={[{ key: 'budgets', label: 'Budgets' }, { key: 'users', label: 'Top users' }, { key: 'models', label: 'Models' }, { key: 'limits', label: 'Limits hit' }]} />
      {view === 'budgets' && <Budgets onError={props.onError} />}
      {s && view === 'users' && (
        <Panel title="Top users" meta="last 30 days">
          <div className="adm-scroll"><table className="admin-table">
            <thead><tr><th>Email</th><Th num>AI cost</Th></tr></thead>
            <tbody>
              {s.top.map((t) => <tr key={t.id}><td><props.Link to={`/admin/users/${encodeURIComponent(t.id)}`}>{t.email}</props.Link></td><td className="num">{usd(t.spentUsd)}</td></tr>)}
              {s.top.length === 0 && <EmptyRow cols={2}>No AI use yet.</EmptyRow>}
            </tbody>
          </table></div>
        </Panel>
      )}
      {s && view === 'models' && <Models s={s} />}
      {s && view === 'limits' && (
        <Panel title="Limits hit" meta="times a request was refused">
          <div className="adm-scroll"><table className="admin-table">
            <thead><tr><th>Limit</th><Th num>Today</Th><Th num>7 days</Th><Th num>30 days</Th></tr></thead>
            <tbody>
              {s.capHits.map((c) => <tr key={c.kind}><td>{capName(c.kind)}</td><td className="num">{c.today}</td><td className="num">{c.last7d}</td><td className="num">{c.last30d}</td></tr>)}
              {s.capHits.length === 0 && <EmptyRow cols={4}>No limit was hit.</EmptyRow>}
            </tbody>
          </table></div>
        </Panel>
      )}
      <How>
        <p>Budgets reset at midnight UTC. When one is used up, the people in it see the sign-up or the trial, never an error. Paying Pro has no daily budget: each person’s monthly allowance bounds it.</p>
        <p>The month is UTC. “On track for” is this month’s spend so far divided by the days so far, times the days in the month.</p>
        {s?.topUps && <p>Top-up money bought and not used yet: {usd(s.topUps.leftUsd)}.</p>}
      </How>
    </section>
  );
}

function SpendChart({ s }: { s: SpendReport }) {
  const models = s.daily!.models;
  const shown = models.length > MAX_SERIES ? models.slice(0, MAX_SERIES - 1) : models;
  const rest = models.filter((x) => !shown.includes(x));
  const series = [...shown.map(modelName), ...(rest.length ? ['Other'] : [])];
  const columns = s.daily!.days.map((d) => ({
    key: d.day, label: d.day.slice(5),
    values: [...shown.map((x) => d.costUsd[x] ?? 0), ...(rest.length ? [rest.reduce((t, x) => t + (d.costUsd[x] ?? 0), 0)] : [])],
  }));
  return (
    <Panel title="Cost per day" meta="last 30 days, by model">
      <ColumnChart label="AI cost per day by model, last 30 days" series={series} columns={columns} format={usd} empty="No AI use in the last 30 days." />
    </Panel>
  );
}

function Models({ s }: { s: SpendReport }) {
  return (
    <Panel title="Models" meta="last 30 days">
      <div className="adm-scroll"><table className="admin-table">
        <thead><tr><th>Model</th><Th num tip="One per model call; a reply can make several">Calls</Th><Th num>AI cost</Th></tr></thead>
        <tbody>
          {(s.models ?? []).map((x) => <tr key={x.model}><td>{modelName(x.model)}</td><td className="num">{x.replies}</td><td className="num">{usd(x.costUsd)}</td></tr>)}
          {(s.models ?? []).length === 0 && <EmptyRow cols={3}>No AI use yet.</EmptyRow>}
        </tbody>
      </table></div>
      {(s.routes ?? []).length > 0 && (
        <div className="adm-scroll"><table className="admin-table">
          <thead><tr><th>Why a request went where</th><Th num>Requests</Th></tr></thead>
          <tbody>{s.routes.map((r) => <tr key={r.reason}><td>{ROUTE_NAMES[r.reason] ?? r.reason}</td><td className="num">{r.requests}</td></tr>)}</tbody>
        </table></div>
      )}
      {s.alwaysBest && (
        <div className="adm-scroll"><table className="admin-table" aria-label="Always use the best model">
          <thead><tr><th>Always the best model: {s.alwaysBest.count} {s.alwaysBest.count === 1 ? 'person' : 'people'}, {s.alwaysBest.applying} on paid Pro</th><Th tip="It applies on paid Pro only">Applies</Th><Th num>AI cost, 30 days</Th></tr></thead>
          <tbody>
            {s.alwaysBest.people.map((p) => <tr key={p.id}><td>{p.email}</td><td>{p.applies ? 'Yes' : 'No: not on paid Pro'}</td><td className="num">{usd(p.spentUsd)}</td></tr>)}
            {s.alwaysBest.people.length === 0 && <EmptyRow cols={3}>Nobody has it on.</EmptyRow>}
          </tbody>
        </table></div>
      )}
    </Panel>
  );
}
