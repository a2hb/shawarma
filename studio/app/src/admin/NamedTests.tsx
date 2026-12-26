// Free Pro's Offers tab (FreePro.tsx; was the Tests tab): free Pro given by hand with an end date that the person is told
// on day 1, and one question on the last day (keep Pro, or back to Free). The owner makes an offer (a name people see, a
// length in days), adds people by address or account, and reads the numbers: per member joined, back on days 1 to 6,
// back on days 7 to 13 (the goal), saw the last-day card, tapped Keep Pro, paid, went back to Free; and the totals against
// the goals (4 of 10 back on days 7 to 13; 2 of 10 pay). Every number comes from /api/admin/tests
// (server/src/operator/namedTests.ts has the rules); this file only words them. No chat text is shown.
import { useEffect, useState, type AnchorHTMLAttributes, type ReactNode } from 'react';
import { Stat, Stats } from './ui';
import { addToTest, createTest, getTest, getTests, removeFromTest, removeTestInvite, type TestAddResult, type TestMember, type TestPlan, type TestReport, type TestSummary } from './adminApi';

type OnError = (e: unknown, set: (m: string) => void) => void;
type LinkTo = (props: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) => ReactNode;

export const DEFAULT_TEST_DAYS = 14;
/** The plan an offer gives, as the admin words name it. */
export const planName = (p: TestPlan | undefined) => (p === 'studio' ? 'Studio' : 'Pro');
export const DEFAULT_TEST_NAME = 'Game night offer';

/** The end of the owner's own day, `days` days after `now`: the moment a new offer ends. */
export function endOfLocalDay(now: Date, days: number): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 23, 59, 59, 999);
  return d;
}
/** "Monday, 30 November" in the owner's own time zone. */
export const longDay = (iso: string | Date, timeZone?: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone });
const shortDay = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** The people typed into the add box: one per line, or split by commas, spaces or semicolons; no doubles. */
export function parsePeople(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean))];
}

export const ADD_RESULT: Record<TestAddResult, string> = {
  added: 'added: {plan} until the end date',
  invited: 'no account yet: joins the offer at the first sign-in',
  already: 'already in this offer',
  paying: 'pays already: nothing changed',
  has_grant: 'has a comp already: end it first (Comps tab)',
  other_test: 'is or was in another offer: one offer per person',
  no_account: 'no such account',
  invalid: 'not an address or an account id',
  full: 'the offer is full (50 people)',
};

/** What became of one person added, with the offer's plan named ("added: Studio until the end date"). */
export const addResult = (result: TestAddResult, plan: TestPlan | undefined) => (ADD_RESULT[result] ?? result).replace('{plan}', planName(plan));

/** A goal line: "3 of 10", whether it reaches the goal, and the goal ("goal: 4 of 10"). */
export function passLine(count: number, need: number, members: number): { main: string; pass: boolean; sub: string } {
  if (!members) return { main: '-', pass: false, sub: 'no members yet' };
  return { main: `${count} of ${members}`, pass: count >= need, sub: `goal: ${need} of ${members}` };
}

const usd = (n: number) => `$${n.toFixed(2)}`;
/** The test's own daily AI pool: today's spend, the day's amount, and whether its members' chat is paused for today. */
export function aiToday(ai: NonNullable<TestSummary['ai']>): { main: string; sub: string; note: string | null } {
  const b = ai.backstop;
  const spent = ai.todayUsd >= ai.capUsd;
  const stopped = Boolean(b && b.spentUsd >= b.budgetUsd);
  const left = b ? Math.max(0, b.budgetUsd - b.spentUsd) : Infinity;
  const paused = spent ? ' · spent: their chat is paused until midnight UTC' : stopped ? ' · paused until midnight UTC by the day’s budget for everyone not paying' : '';
  // the day's budget for everyone not paying stays over the test: say so when it, not the test's own amount, is what stops the test
  const note = b && !spent && left < ai.capUsd - ai.todayUsd
    ? `The day’s budget for everyone not paying is ${usd(b.budgetUsd)}, and ${usd(b.spentUsd)} of it is used today (Free, trials and visitors, with the offers). It stops this offer’s members ${stopped ? 'now' : `after ${usd(left)} more`}, before the offer’s own ${usd(ai.capUsd)}. To give the offer its full amount, add extra money for its days in AI spending.`
    : null;
  return { main: usd(ai.todayUsd), sub: `of ${usd(ai.capUsd)} a day for this offer’s members together${paused}`, note };
}

/**
 * Before a test starts: the day's budget for everyone not paying stays over every test, so when it is lower than a
 * test's own pool the owner is told, with the two numbers. Null when there is nothing to warn about.
 */
export function poolWarning(b: { capUsd: number; budgetUsd: number } | undefined): string | null {
  if (!b || b.budgetUsd >= b.capUsd) return null;
  return `The day’s budget for everyone not paying is ${usd(b.budgetUsd)}. An offer’s own budget is ${usd(b.capUsd)} a day. The lower one wins: an offer’s members would be stopped at ${usd(b.budgetUsd)} a day or less (Free, trials and visitors use the same budget). Before you start an offer, add extra money for its days in AI spending.`;
}

const yes = (v: boolean) => (v ? <strong>yes</strong> : <span className="admin-empty">no</span>);
/** The week-2 cell: yes, "no", or "open" while the member's days 7 to 13 are not over and nothing was done yet. */
export const week2Cell = (m: Pick<TestMember, 'week2' | 'week2Done'>) => (m.week2 ? 'yes' : m.week2Done ? 'no' : 'open');
export const backCell = (m: Pick<TestMember, 'backToFree'>) => (m.backToFree === 'tapped' ? 'yes, by choice' : m.backToFree === 'ended' ? 'yes, the offer ended' : 'no');

/** One test's numbers and members. `Link`: the admin view's own link. `onRemove`/`onRemoveInvite`: absent in a read-only view. */
export function TestView(props: { r: TestReport; Link: LinkTo; busy?: boolean; onRemove?(userId: string, email: string): void; onRemoveInvite?(email: string): void }) {
  const { r, Link } = props;
  const t = r.totals;
  const w2 = passLine(t.week2, t.week2Need, t.members);
  const paid = passLine(t.paid, t.paidNeed, t.members);
  const plan = planName(r.plan);
  return (
    <>
      <Stats>
        <Stat label="Gives" value={plan} note={`free ${plan} for ${r.days} days`} />
        <Stat label="Members" value={t.members} note={r.ended ? `ended ${longDay(r.endsAt)}` : `ends ${longDay(r.endsAt)}`} />
        <Stat label="Back days 7–13" tone="goal" value={w2.main} note={`${w2.sub}${t.members && t.week2Done < t.members ? ` · ${t.members - t.week2Done} still open` : ''}${w2.pass ? ' · reached' : ''}`} />
        <Stat label={`Paid for ${plan}`} value={paid.main} note={`${paid.sub}${paid.pass ? ' · reached' : ''}`} />
        <Stat label="Saw the last-day card" value={t.sawAsk} note={`${t.keepPro} tapped Keep ${plan} · ${t.backToFree} back to Free`} />
        {r.ai && <Stat label="AI spend today" value={aiToday(r.ai).main} note={aiToday(r.ai).sub} testId="test-ai" />}
      </Stats>
      {r.ai && aiToday(r.ai).note && <p className="w2-note" data-testid="test-ai-note">{aiToday(r.ai).note} <Link to="/admin/ai-spending">Open AI spending</Link></p>}
      <div className="admin-card w2-scroll">
        <table className="admin-table w2-table">
          <thead><tr>
            <th>Person</th><th>Joined</th><th title="Made or changed a track on days 0 to 6 after joining">Back days 0–6</th>
            <th className="w2-goal" title="Made or changed a track on days 7 to 13 after joining: the goal">Back days 7–13</th>
            <th title="Saw the last-day card">Saw card</th><th>Keep {plan}</th><th>Paid</th><th>Back to Free</th>{props.onRemove && <th />}
          </tr></thead>
          <tbody>
            {r.members.length === 0 && <tr><td colSpan={props.onRemove ? 9 : 8} className="admin-empty">Nobody is in this offer yet.</td></tr>}
            {r.members.map((m) => (
              <tr key={m.userId}>
                <td><Link to={`/admin/users/${encodeURIComponent(m.userId)}`} title="Open this person's page">{m.email}</Link></td>
                <td>{shortDay(m.joinedAt)}</td>
                <td>{yes(m.week1)}</td>
                <td className="w2-goal">{m.week2 ? <strong>yes</strong> : <span className="admin-empty">{week2Cell(m)}</span>}</td>
                <td>{yes(m.sawAsk)}</td>
                <td>{yes(m.keepPro)}</td>
                <td>{yes(m.paid)}</td>
                <td>{m.backToFree ? backCell(m) : <span className="admin-empty">no</span>}</td>
                {props.onRemove && <td><button type="button" className="btn btn-ghost" disabled={props.busy || r.ended} onClick={() => props.onRemove!(m.userId, m.email)}>Remove</button></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {r.invites.length > 0 && (
        <>
          <h2>Waiting for a first sign-in</h2>
          <div className="admin-card">
            <table className="admin-table">
              <tbody>{r.invites.map((email) => (
                <tr key={email}>
                  <td>{email}</td>
                  <td className="admin-dim">{r.ended ? 'the offer ended: does not join' : 'joins the offer at the first sign-in, to the same end date'}</td>
                  {props.onRemoveInvite && <td><button type="button" className="btn btn-ghost" disabled={props.busy} onClick={() => props.onRemoveInvite!(email)}>Take off the list</button></td>}
                </tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}
      {t.removed > 0 && <p className="w2-note">{t.removed} {t.removed === 1 ? 'person was' : 'people were'} taken out of this offer and {t.removed === 1 ? 'is' : 'are'} not counted.</p>}
    </>
  );
}

export function NamedTests(props: { search: string; onError: OnError; Link: LinkTo }) {
  const { Link } = props;
  const wanted = new URLSearchParams(props.search).get('id');
  const [list, setList] = useState<TestSummary[] | null>(null);
  const [r, setR] = useState<TestReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(DEFAULT_TEST_NAME);
  const [days, setDays] = useState(String(DEFAULT_TEST_DAYS));
  const [plan, setPlan] = useState<TestPlan>('pro');
  const [people, setPeople] = useState('');
  const [results, setResults] = useState<{ who: string; result: TestAddResult }[] | null>(null);
  const fail = (e: unknown) => props.onError(e, setError);
  const [budget, setBudget] = useState<{ capUsd: number; budgetUsd: number } | undefined>(undefined);
  const loadList = () => getTests().then((x) => { setList(x.tests); setBudget(x.budget); }, fail);
  useEffect(() => { void loadList(); }, []);
  const id = wanted ?? list?.[0]?.id ?? null;
  useEffect(() => {
    setResults(null);
    if (!id) { setR(null); return; }
    getTest(id).then(setR, fail);
  }, [id]);
  const act = async (fn: () => Promise<TestReport>) => {
    setBusy(true);
    setError(null);
    try { setR(await fn()); await loadList(); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const n = Math.floor(Number(days));
  const daysOk = Number.isInteger(n) && n >= 1 && n <= 60;
  const end = daysOk ? endOfLocalDay(new Date(), n) : null;
  const typed = parsePeople(people);
  return (
    <section className="admin-section" aria-label="Offers">
      {error && <p role="alert" className="err-text">{error}</p>}
      {list && list.length > 0 && (
        <div className="admin-card">
          <table className="admin-table">
            <thead><tr><th>Offer</th><th>Gives</th><th>Ends</th><th>Members</th><th title="Made or changed a track on days 7 to 13 after joining">Back days 7–13</th><th>Paid</th></tr></thead>
            <tbody>{list.map((t) => (
              <tr key={t.id} className={t.id === id ? 'w2-base' : undefined}>
                <td><Link to={`/admin/free-pro?id=${encodeURIComponent(t.id)}`} aria-current={t.id === id ? 'true' : undefined}>{t.name}</Link></td>
                <td>{planName(t.plan)}</td>
                <td>{longDay(t.endsAt)}{t.ended && <> <span className="admin-badge">ended</span></>}</td>
                <td>{t.totals.members}{t.invites.length ? ` + ${t.invites.length} waiting` : ''}</td>
                <td>{passLine(t.totals.week2, t.totals.week2Need, t.totals.members).main}</td>
                <td>{passLine(t.totals.paid, t.totals.paidNeed, t.totals.members).main}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {list && list.length === 0 && <p className="admin-empty">No offer yet. Make the first one below.</p>}

      {r && (
        <>
          <h2>{r.name}</h2>
          <TestView r={r} Link={Link} busy={busy}
            onRemove={(userId, email) => { if (window.confirm(`Take ${email} out of “${r.name}”? Their free ${planName(r.plan)} ends now.`)) void act(() => removeFromTest(r.id, userId)); }}
            onRemoveInvite={(email) => void act(() => removeTestInvite(r.id, email))} />
          {!r.ended && (
            <div className="admin-actions">
              <form onSubmit={(e) => {
                e.preventDefault();
                if (!typed.length) return;
                void act(async () => { const out = await addToTest(r.id, typed); setResults(out.results); setPeople(''); return out.test; });
              }}>
                <label className="admin-comp-note">Add people <input type="text" value={people} onChange={(e) => setPeople(e.target.value)} placeholder="email addresses or account ids, with commas or spaces between" aria-label="People to add" /></label>
                <button type="submit" className="btn btn-outline" disabled={busy || typed.length === 0 || typed.length > 50}>Add to the offer</button>
              </form>
              <p className="admin-dim">Each person gets {planName(r.plan)} until {longDay(r.endsAt)}, the offer's end. A person who pays already is left as they are.</p>
              {results && <ul className="admin-dim" aria-label="What happened">{results.map((x) => <li key={x.who}><strong>{x.who}</strong>: {addResult(x.result, r.plan)}</li>)}</ul>}
            </div>
          )}
        </>
      )}

      <section className="adm-panel adm-new-offer" aria-label="New offer">
      <div className="adm-panel-head"><h2>New offer</h2></div>
      {poolWarning(budget) && <p className="w2-note" role="note" data-testid="test-pool-warning"><strong>Before you start:</strong> {poolWarning(budget)} <Link to="/admin/ai-spending">Open AI spending</Link></p>}
      <div className="admin-actions">
        <form onSubmit={(e) => {
          e.preventDefault();
          if (!end || !name.trim()) return;
          void act(async () => { const made = await createTest(name.trim(), n, end.toISOString(), plan); window.history.replaceState(null, '', `/admin/free-pro?id=${encodeURIComponent(made.id)}`); return made; });
        }}>
          <label>Name people see <input type="text" value={name} maxLength={60} required onChange={(e) => setName(e.target.value)} /></label>
          <label>Gives <select value={plan} onChange={(e) => setPlan(e.target.value === 'studio' ? 'studio' : 'pro')} aria-label="Plan the offer gives"><option value="pro">Pro</option><option value="studio">Studio</option></select></label>
          <label>Days <input type="number" min={1} max={60} step={1} value={days} required onChange={(e) => setDays(e.target.value)} /></label>
          <button type="submit" className="btn btn-primary" disabled={busy || !end || !name.trim()}>Make the offer</button>
        </form>
        <p className="admin-dim">{end ? `It ends on ${longDay(end)}, at the end of your day. Every member's free ${planName(plan)} stops then, by itself.` : 'Days: a whole number from 1 to 60.'}</p>
      </div>
      </section>
    </section>
  );
}
