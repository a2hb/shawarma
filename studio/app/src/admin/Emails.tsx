// Emails and push (/admin/emails): the come-back emails (day 1, 3 and 7), the weekly email, and push messages: on or
// off, and per kind what was sent, opened and what came of it; and the week's idea (its words can be changed here; a
// week left alone takes the list's). Rules and switches are folded at the foot.
import { useState } from 'react';
import { getComebackMail, getPushReport, getWeekIdeas, setWeekIdea, type ComebackMailReport, type PushReport, type WeekIdeasReport, type WeekIdeaWords } from './adminApi';
import { WeekIdeaField, MAIL_NAMES, mailNote, mailState, shortDay, weeklyNote } from './Week2';
import { ErrorLine, How, PageHead, Panel, Pill, Stat, Stats, Tabs, Th, useLoad, type OnError } from './ui';

const PUSH_NAMES = { friend: 'A friend changed the track', free: 'Free changes are back' } as const;

type View = 'email' | 'push' | 'idea';
export function EmailsView({ m, p, ideas, onSaveIdea, view, onView }: {
  m: ComebackMailReport | null; p: PushReport | null; view: View; onView(v: View): void;
  ideas?: WeekIdeasReport | null; onSaveIdea?(week: string, idea: WeekIdeaWords): Promise<void>;
}) {
  const kinds = m ? [...m.kinds, ...(m.weekly ? [m.weekly] : [])] : [];
  const sum = (k: 'sent' | 'opened' | 'unsubscribed' | 'workedAfter') => kinds.reduce((t, x) => t + x[k], 0);
  const state = m ? mailState(m) : null;
  return (
    <>
      <Stats>
        <Stat label="Emails sent" value={sum('sent')} note={state ? `come-back emails ${state.label}` : 'not known'} />
        <Stat label="Opened the link" value={sum('opened')} note={sum('sent') ? `${Math.round((sum('opened') / sum('sent')) * 100)}% of sent` : '–'} />
        <Stat label="Came back after" value={sum('workedAfter')} note="made or changed a track" />
        <Stat label="Push devices" value={p?.devices ?? '–'} note={p ? (p.on ? `${p.people} ${p.people === 1 ? 'person' : 'people'} said yes` : 'push is off') : 'not known'} />
      </Stats>
      <Tabs label="Channel" value={view} onChange={onView} tabs={[{ key: 'email', label: 'Emails' }, { key: 'push', label: 'Push' }, ...(ideas ? [{ key: 'idea' as const, label: 'This week’s idea' }] : [])]} />
      {view === 'email' && m && (
        <Panel title="Emails" meta={state && <Pill tone={state.off ? 'warn' : 'ok'}>{state.off ? `Off: ${state.label}` : 'On'}</Pill>}>
          <div className="adm-scroll"><table className="admin-table adm-facts">
            <thead><tr><th>Email</th><Th num>Sent</Th><Th num tip="Used the email's sign-in link">Opened</Th><Th num tip="Made or changed a track after it">Came back</Th><Th num>Unsub.</Th><Th num>Bounced</Th><Th num tip="Marked as spam">Spam</Th></tr></thead>
            <tbody>
              {m.kinds.map((k) => (
                <tr key={k.kind}>
                  <td><strong>{MAIL_NAMES[k.kind]}</strong>{mailNote(k) && <div className="adm-dim">{mailNote(k)}</div>}</td>
                  <td className="num" data-label="Sent">{k.sent}</td><td className="num" data-label="Opened">{k.opened}</td><td className="num" data-label="Came back">{k.workedAfter}</td><td className="num" data-label="Unsub.">{k.unsubscribed}</td><td className="num" data-label="Bounced">{k.bounced}</td><td className="num" data-label="Spam">{k.complained}</td>
                </tr>
              ))}
              {m.weekly && (
                <tr>
                  <td><strong>Weekly</strong><div className="adm-dim">{weeklyNote(m.weekly)}</div></td>
                  <td className="num" data-label="Sent">{m.weekly.sent}</td><td className="num" data-label="Opened">{m.weekly.opened}</td><td className="num" data-label="Came back">{m.weekly.workedAfter}</td><td className="num" data-label="Unsub.">{m.weekly.unsubscribed}</td><td className="num" data-label="Bounced">{m.weekly.bounced}</td><td className="num" data-label="Spam">{m.weekly.complained}</td>
                </tr>
              )}
            </tbody>
          </table></div>
        </Panel>
      )}
      {view === 'idea' && ideas && onSaveIdea && <Panel><WeekIdeaField r={ideas} onSave={onSaveIdea} /></Panel>}
      {view === 'push' && p && (
        <Panel title="Push" meta={<Pill tone={p.on ? 'ok' : 'warn'}>{p.on ? 'On' : 'Off'}</Pill>}>
          <div className="adm-scroll"><table className="admin-table">
            <thead><tr><th>Message</th><Th num>Sent</Th><Th num tip="Reached a device">Reached</Th><Th num tip="Tapped the message">Opened</Th></tr></thead>
            <tbody>{p.kinds.map((k) => (
              <tr key={k.kind}><td><strong>{PUSH_NAMES[k.kind]}</strong></td><td className="num">{k.sent}</td><td className="num">{k.delivered}</td><td className="num">{k.opened}</td></tr>
            ))}</tbody>
          </table></div>
        </Panel>
      )}
    </>
  );
}

export function Emails(props: { onError: OnError }) {
  // each block has its own request: a server without one shows the rest
  const [m, error] = useLoad(() => getComebackMail().catch(() => null), props.onError);
  const [p] = useLoad(() => getPushReport().catch(() => null), props.onError);
  const [view, setView] = useState<View>('email');
  const [ideas, , setIdeas] = useLoad(() => getWeekIdeas().catch(() => null), props.onError);
  const saveIdea = async (week: string, idea: WeekIdeaWords) => { await setWeekIdea(week, idea); setIdeas(await getWeekIdeas()); };
  return (
    <section className="admin-section">
      <PageHead title="Emails and push" sub="Messages that bring people back, and what came of them." />
      <ErrorLine error={error} />
      {(m !== null || p !== null || ideas !== null) && <EmailsView m={m} p={p} ideas={ideas} onSaveIdea={saveIdea} view={view} onView={setView} />}
      <How>
        {m && <p>{m.blocked ? 'The come-back emails are switched on, but the server has no RESEND_WEBHOOK_SECRET: bounces and spam complaints would never be known, so none go out.'
          : m.on ? `Come-back emails go to accounts made from ${shortDay(m.since)} on that ticked “Email me about my track”: day 1, day 3 (with a new version of their track) and day 7 (only to people who opened an earlier one).`
            : 'No come-back email goes out until Come-back mail is on in Settings.'}</p>}
        <p>A kind pauses itself after a spam complaint, or when unsubscribes pass 2%. “Opened” counts the email’s sign-in link being used: the emails carry no tracking picture.</p>
        {m && <p>New versions today: ${m.versionSpentTodayUsd.toFixed(2)} of ${m.versionDailyCapUsd.toFixed(2)}.{m.weekly ? ` This week’s track (“${m.weekly.idea.en}”): ${m.weekly.madeThisWeek} ${m.weekly.madeThisWeek === 1 ? 'person' : 'people'} made it.` : ''}</p>}
        {p && <p>Push: {p.why === 'worker-off' ? 'off, SHAWARMA_PUSH_WORKER is “off”. ' : p.why === 'no-keys' ? 'off, the server has no push keys. ' : p.why === 'switch-off' ? 'off, Push messages is off in Settings. ' : ''}Turned off: {p.turnedOff.device} on a device, {p.turnedOff.friend} the friend switch, {p.turnedOff.free} the free-changes switch. {p.gone} {p.gone === 1 ? 'device was' : 'devices were'} dropped because the push service said it is gone.</p>}
      </How>
    </section>
  );
}
