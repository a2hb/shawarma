// Shawarma is working: the spit's slices sway one after another, as if being shaved, and a drop falls
// (still when the device asks for less motion), with a word on what it is doing. Replaces the three dots.
// `markOnly` (a phone, mock v3): the spit alone, in ember, where the reply will start, pulsing slowly; no words
// (unless it waits with a clock, Wait.tsx).
import { SKEWER, SKEWER_LINE, SLICES, SLICE_LINE } from '../brand/markPaths';
import { t } from '../i18n';

export function Working({ label, markOnly, clock }: { label: string; markOnly?: boolean; /** The wait so far and how long it usually takes, under the words (Wait.tsx): the words show on a phone too. */ clock?: string }) {
  return (
    <span className={`working${markOnly ? ' mark-only' : ''}`} role="status" aria-label={clock ? label : t('chat.writingLabel')}>
      <svg className="spit" viewBox="8 2 48 60" aria-hidden="true" strokeLinejoin="round" strokeLinecap="round">
        <path d={SKEWER} fill="none" stroke="currentColor" strokeWidth={SKEWER_LINE} />
        {SLICES.map((d, i) => <path key={d} className={`slice s${i + 1}`} d={d} strokeWidth={SLICE_LINE} />)}
        <circle className="drip" cx="50" cy="46" r="2" />
      </svg>
      {clock ? <span className="wait-words">{label}<span className="wait-clock">{clock}</span></span> : !markOnly && <span>{label}</span>}
    </span>
  );
}
