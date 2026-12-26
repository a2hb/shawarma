import { useId } from 'react';
import { ARABIC_TERMS, LEADS, MAQAMAT, RHYTHMS, maqamOf, quarterTones, rhythmOf, type ArabicPicks, type Maqam } from '@shawarma/shared';
import { lang, t } from '../i18n';
import { track } from '../seo/track';
import type { ArabicState } from './state';
import './arabic.css';

/** A label in the page's language; on an English page with its Arabic term beside it. */
export function Both({ en, ar }: { en: string; ar: string }) {
  if (lang() === 'ar') return <>{ar}</>;
  return <>{en} <span className="arabic-term" lang="ar" dir="rtl">{ar}</span></>;
}
const LABELS = { mode: 'studio.arabic.mode', maqam: 'studio.arabic.maqam', rhythm: 'studio.arabic.rhythm', lead: 'studio.arabic.lead' } as const;
/** One of the four labels: the page's words, and on an English page the Arabic term (ARABIC_TERMS) beside them. */
const Label = ({ k }: { k: keyof typeof LABELS }) => <Both en={t(LABELS[k])} ar={ARABIC_TERMS[k]} />;

/**
 * The scale picture: the maqam's seven notes, the quarter tones marked (in the page's language: "E" with "half-flat"
 * under it, «مي» with «نص بيمول»), and the line that says they play as written.
 */
export function Scale({ maqam, feel }: { maqam: Maqam; feel?: boolean }) {
  const ar = lang() === 'ar';
  const name = ar ? maqam.ar : maqam.en;
  const qt = quarterTones(maqam);
  const noteName = (i: number) => (ar ? maqam.notes[i].ar : maqam.notes[i].en);
  const line = qt.length === 0 ? t('studio.arabic.noQuarter', { name })
    : qt.length === 1 ? t('studio.arabic.quarterOne', { name, note: ar ? qt[0].ar : qt[0].en })
      : t('studio.arabic.quarterTwo', { name, notes: qt.map((x) => (ar ? x.ar : x.en)).join(ar ? ' و' : ' and ') });
  return (
    <div className="arabic-scale-wrap">
      <ol className="arabic-scale" aria-label={t('studio.arabic.notes', { name })}>
        {maqam.notes.map((x, i) => {
          const quarter = !Number.isInteger(x.step);
          // the main name and what goes under it: "E" / "half-flat"; «سي» / «بيمول»
          const [main, ...rest] = ar ? x.ar.split(' ') : [x.short];
          const under = ar ? rest.join(' ') : quarter ? t('studio.arabic.halfFlat') : '';
          return (
            <li key={i} className={quarter ? 'qt' : undefined} aria-label={noteName(i)} data-step={x.step}>
              <span aria-hidden="true">{main}</span>
              {under && <small aria-hidden="true">{under}</small>}
            </li>
          );
        })}
      </ol>
      <p className="arabic-line">{feel && <span className="arabic-feel">{maqam.feel[ar ? 'ar' : 'en']}. </span>}{line}</p>
    </div>
  );
}

/**
 * Arabic mode on the request screen: one switch; with it on, three pickers (maqam, rhythm, lead), each one tap and
 * each optional (a second tap takes it off). The picks go with the request (projects/AskFirst.tsx). Only what the
 * library really plays is offered (shared/arabic.ts): no qanun, no mizmar.
 */
/** `inline`: off on a phone, the switch alone on the line of "Start from a ready track" (no card: no height of its own). */
/** `small`: inside the question screen's Describe it panel: a small switch, its pickers open under it. */
export function ArabicMode(props: { value: ArabicState; onChange(next: ArabicState): void; disabled?: boolean; phone?: boolean; inline?: boolean; small?: boolean }) {
  const { value, onChange, disabled } = props;
  const ids = useId();
  const ar = lang() === 'ar';
  const set = (picks: ArabicPicks) => onChange({ ...value, picks });
  const toggle = (on: boolean) => {
    if (on) track('arabic-mode-on', { place: 'ask' });
    onChange({ ...value, on });
  };
  const pick = (picker: keyof ArabicPicks, id: string) => {
    const now = value.picks[picker] === id;
    const { [picker]: _, ...rest } = value.picks;
    set(now ? rest : { ...rest, [picker]: id });
    if (!now) track('arabic-pick', { picker, value: id });
  };
  const maqam = maqamOf(value.picks.maqam);
  const rhythm = rhythmOf(value.picks.rhythm);
  const chips = (picker: keyof ArabicPicks, list: readonly { id: string; en: string; ar: string }[]) => (
    <div className="arabic-chips" role="group" aria-labelledby={`${ids}-${picker}`}>
      {list.map((x) => (
        <button key={x.id} type="button" className="arabic-chip" aria-pressed={value.picks[picker] === x.id} disabled={disabled}
          onClick={() => pick(picker, x.id)}><Both en={x.en} ar={x.ar} /></button>
      ))}
    </div>
  );
  return (
    <section className={`arabic-mode${value.on ? ' on' : ''}${props.phone ? ' phone' : ''}${props.inline && !value.on ? ' inline' : ''}${props.small ? ' small' : ''}`} aria-labelledby={`${ids}-mode`}>
      <label className="switch-row arabic-switch">
        <span id={`${ids}-mode`}><Label k="mode" /></span>
        <input type="checkbox" switch="" role="switch" checked={value.on} disabled={disabled} onChange={(e) => toggle(e.target.checked)} />
      </label>
      {value.on && (
        <div className="arabic-grid">
          <div className="arabic-picker maqam">
            <span className="arabic-label" id={`${ids}-maqam`}><Label k="maqam" /></span>
            {chips('maqam', MAQAMAT)}
          </div>
          {maqam && (
            <div className="arabic-picker scale">
              <Scale maqam={maqam} feel />
            </div>
          )}
          <div className="arabic-picker rhythm">
            <span className="arabic-label-row">
              <span className="arabic-label" id={`${ids}-rhythm`}><Label k="rhythm" /></span>
              {rhythm && <span className="arabic-count">{t('studio.arabic.usedRhythm', { name: ar ? rhythm.ar : rhythm.en, beats: t('studio.arabic.beats', { count: rhythm.beats }) })}</span>}
            </span>
            {chips('rhythm', RHYTHMS)}
          </div>
          <div className="arabic-picker lead">
            <span className="arabic-label" id={`${ids}-lead`}><Label k="lead" /></span>
            {chips('lead', LEADS)}
          </div>
        </div>
      )}
    </section>
  );
}
