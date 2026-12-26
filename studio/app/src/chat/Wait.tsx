// The wait for a reply: what Shawarma is doing in words, a clock, how long it usually takes, and what happens if the
// page goes away. The clock ticks here, so the chat is not drawn again every second.
import { useEffect, useState } from 'react';
import { Working } from './Working';
import { waitClock } from './land';
import { t } from '../i18n';

export function Wait(props: { /** When the wait began (ms since the epoch). */ since: number; /** What it is doing ("Changing the drums…"). */ words: string; phone: boolean; /** On the free changes: say a cut reply costs none. */ free: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);
  const clock = `${waitClock((now - props.since) / 1000)} · ${t('chat.wait.usual')}`;
  return (
    <div className="wait">
      <Working label={props.words} clock={clock} markOnly={props.phone} />
      {props.phone
        ? <><p className="msg-note">{t('chat.wait.lock')}</p>{props.free && <p className="msg-note">{t('chat.wait.cutFree')}</p>}</>
        : <p className="msg-note">{t('chat.wait.close')}{props.free ? ` ${t('chat.wait.cutFree')}` : ''}</p>}
    </div>
  );
}
