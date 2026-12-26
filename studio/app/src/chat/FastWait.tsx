// The wait while something of the reply already sounds (first sound fast): the words and the clock as in Wait.tsx,
// and under them a list: the starter's style, the starter, each part that plays, and what is coming. The rules (what
// is named, and from which facts) are in fast.ts.
import { useEffect, useState } from 'react';
import { Working } from './Working';
import { waitClock } from './land';
import { fastRows, fastWords, type FastRun } from './fast';
import { t } from '../i18n';

export function FastWait(props: { run: FastRun; /** When the wait began (ms since the epoch). */ since: number; phone: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);
  const { run } = props;
  const clock = `${waitClock((now - props.since) / 1000)} · ${t(run.steps.length ? 'chat.fast.clockParts' : 'chat.fast.clockStarter')}`;
  return (
    <div className="wait fast-wait" data-testid="fast-wait">
      <Working label={fastWords(run) ?? t('chat.wait.generic')} clock={clock} markOnly={props.phone} />
      <ul className="steps" aria-label={t('chat.fast.list')}>
        {fastRows(run, now).map((r) => (
          <li key={r.key} className={`step ${r.state}`} data-step={r.key}>
            <span className="step-dot" aria-hidden="true">
              {r.state === 'done' && <svg viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M3 7.5l2.6 2.6L11 4.5" /></svg>}
            </span>
            <span className="step-label">{r.label}</span>
            {r.note && <span className="step-state">{r.note}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
