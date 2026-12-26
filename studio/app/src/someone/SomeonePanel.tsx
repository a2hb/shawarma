// "A track for someone" inside the question screen's For someone card (projects/AskFirst.tsx; rules in ./someone.ts).
// Steps with a progress bar, big boxes to tap, and the answers given as chips above (a tap on one goes back to it):
// the occasion, who it is for (skipped when the occasion says it: "A friend"), then how it should feel and which sound
// leads (chosen already from the occasion). "Make the track" sends the sentence made from the answers through the
// question screen's own request (onAsk: a new track, one normal reply), named after the occasion.
// Before any step: when nothing is left to answer with (the week's free changes are used) or the plan keeps no more
// tracks, the panel says so, with the way to more, instead of the steps.
import { useEffect, useId, useRef, useState } from 'react';
import { getBillingStatus } from '../account/billingApi';
import { limitFromStatus } from '../chat/chatModel';
import { t, type MessageKey } from '../i18n';
import { track } from '../seo/track';
import {
  DEFAULTS, previewLine, relationAfter, rememberSomeone, someoneRequest, someoneSteps, someoneTrackName, stepAfter, trackRoom,
  SOMEONE_FEELS, SOMEONE_OCCASIONS, SOMEONE_RELATIONS, SOMEONE_SOUNDS,
  type SomeoneFeel, type SomeoneOccasion, type SomeoneRelation, type SomeoneSound, type SomeoneStep,
} from './someone';
import './someone.css';
import { appErrorText } from '../songs/pageError';

/** Before the steps: the week's free changes (the billing status, as the request itself reads it), then room for a new track. */
async function whyNot(): Promise<{ message: string; upgrade: boolean } | null> {
  const status = await getBillingStatus().catch(() => null);
  const limit = limitFromStatus(status);
  if (limit) return { message: limit.message, upgrade: limit.canUpgrade };
  return trackRoom();
}

const k = (s: string) => s as MessageKey;

export function SomeonePanel(props: {
  phone: boolean;
  /** Another tap on the question screen is running. */
  busy: boolean;
  /** The question screen's request: a new track named `name`, the words sent to its chat; resolves to the new track's id. */
  onAsk(words: string, from?: undefined, name?: string): Promise<string | void>;
  onUpgrade?: () => void;
  upgradeLabel?: string;
  /** Tests and screenshots: open on an occasion and a step. */
  start?: { occasion: SomeoneOccasion; step: SomeoneStep };
  /** The panel's own makePrime for its main button (the runtime's tap over it, AskFirst primeSend). */
  primeRef?: (el: HTMLButtonElement | null) => void;
}) {
  const [step, setStep] = useState<SomeoneStep>(props.start?.step ?? 'occasion');
  const [occasion, setOccasion] = useState<SomeoneOccasion | null>(props.start?.occasion ?? null);
  const [relation, setRelation] = useState<SomeoneRelation | null>(props.start ? relationAfter(props.start.occasion, null) : null);
  const [feel, setFeel] = useState<SomeoneFeel>(props.start ? DEFAULTS[props.start.occasion].feel : 'calm');
  const [sound, setSound] = useState<SomeoneSound>(props.start ? DEFAULTS[props.start.occasion].sound : 'piano');
  const [making, setMaking] = useState(false);
  const [limit, setLimit] = useState<{ message: string; upgrade: boolean } | null>(null);
  const [error, setError] = useState<{ message: string; upgrade: boolean } | null>(null);
  const ids = useId();
  const box = useRef<HTMLElement>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  // opened: counted, and asked once whether a track can be made now
  useEffect(() => {
    track('someone-open');
    void whyNot().then((no) => { if (mounted.current) setLimit(no); });
  }, []);
  // a new step: the keyboard's place moves to its chosen answer (or its first box)
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    box.current?.querySelector<HTMLElement>('.someone-step [aria-pressed="true"], .someone-step button')?.focus();
  }, [step]);

  const steps = someoneSteps(occasion);
  const at = Math.max(0, steps.indexOf(step));
  const go = (s: SomeoneStep | null) => { if (s) setStep(s); };

  const pickOccasion = (o: SomeoneOccasion) => {
    if (o !== occasion) { setFeel(DEFAULTS[o].feel); setSound(DEFAULTS[o].sound); }
    setRelation(relationAfter(o, relation, occasion));
    setOccasion(o);
    track('someone-occasion', { occasion: o });
    go(stepAfter('occasion', o));
  };
  const pickRelation = (r: SomeoneRelation) => { setRelation(r); go(stepAfter('who', occasion)); };

  const make = async () => {
    if (!occasion || !relation || making || props.busy) return;
    setMaking(true);
    setError(null);
    try {
      const id = await props.onAsk(someoneRequest({ occasion, relation, feel, sound }), undefined, someoneTrackName(occasion));
      if (typeof id === 'string') {
        rememberSomeone(id, { occasion, relation });
        track('someone-made', { occasion });
      }
    } catch (e) {
      if (mounted.current) setError({ message: appErrorText(e), upgrade: Boolean((e as { canUpgrade?: boolean }).canUpgrade) });
    } finally {
      if (mounted.current) setMaking(false);
    }
  };

  const problem = (p: { message: string; upgrade: boolean }) => (
    <div role="alert" className="someone-alert">
      <p>{p.message}</p>
      {p.upgrade && props.onUpgrade && <button type="button" className="btn btn-primary" onClick={props.onUpgrade}>{props.upgradeLabel ?? t('studio.start.upgrade')}</button>}
    </div>
  );
  if (limit) return <section ref={box} className="ask-panel someone-panel" data-step="limit">{problem(limit)}</section>;

  const off = making || props.busy;
  /** Big boxes to tap: one answer each. */
  const boxes = <T extends string>(q: string, list: readonly T[], value: T | null, set: (v: T) => void, label: (v: T) => string, hint?: (v: T) => string) => (
    <div className={`someone-boxes${hint ? ' with-hint' : ''}`} role="group" aria-labelledby={`${ids}-${q}`}>
      {list.map((v) => (
        <button key={v} type="button" className="someone-box" aria-pressed={v === value} disabled={off} onClick={() => set(v)}>
          <span className="someone-box-name">{label(v)}</span>
          {hint && <span className="someone-box-hint">{hint(v)}</span>}
        </button>
      ))}
    </div>
  );
  // the answers given so far, as chips: a tap goes back to that step (never asked again otherwise)
  const answers: { step: SomeoneStep; text: string }[] = [];
  if (occasion && step !== 'occasion') answers.push({ step: 'occasion', text: t(k(`someone.occ.${occasion}`)) });
  if (relation && steps.includes('who') && step === 'style') answers.push({ step: 'who', text: t(k(`someone.who.${relation}`)) });

  let body: React.ReactNode;
  let note: string;
  let action: React.ReactNode = null;
  if (step === 'occasion' || !occasion) {
    body = (
      <>
        <h2 className="someone-q" id={`${ids}-occasion`}>{t('someone.occasionQ')}</h2>
        {boxes('occasion', SOMEONE_OCCASIONS, occasion, pickOccasion, (o) => t(k(`someone.occ.${o}`)), (o) => t(k(`someone.occHint.${o}`)))}
      </>
    );
    note = t(steps.includes('who') ? 'someone.nextWho' : 'someone.nextStyle');
    if (occasion) action = <button type="button" className="ask-make" disabled={off} onClick={() => go(stepAfter('occasion', occasion))}>{t('someone.next')}</button>;
  } else if (step === 'who') {
    body = (
      <>
        <h2 className="someone-q" id={`${ids}-who`}>{t('someone.whoQ')}</h2>
        {boxes('who', SOMEONE_RELATIONS, relation, pickRelation, (v) => t(k(`someone.who.${v}`)))}
      </>
    );
    note = t('someone.nextStyle');
    if (relation) action = <button type="button" className="ask-make" disabled={off} onClick={() => go(stepAfter('who', occasion))}>{t('someone.next')}</button>;
  } else {
    body = (
      <>
        <h2 className="someone-q" id={`${ids}-feel`}>{t('someone.feelQ')}</h2>
        {boxes('feel', SOMEONE_FEELS, feel, setFeel, (v) => t(k(`someone.feel.${v}`)))}
        <h2 className="someone-q" id={`${ids}-sound`}>{t('someone.soundQ')}</h2>
        {boxes('sound', SOMEONE_SOUNDS, sound, setSound, (v) => t(k(`someone.sound.${v}`)))}
      </>
    );
    note = relation ? t('someone.whoNote', { line: previewLine({ occasion, relation }) }) : '';
    action = (
      <button ref={props.primeRef} type="button" className="ask-make" disabled={off || !relation} aria-busy={making} onClick={() => void make()}>
        {making ? t('studio.start.opening') : t('someone.make')}
      </button>
    );
  }

  return (
    <section ref={box} className="ask-panel someone-panel" data-step={step} aria-labelledby={`${ids}-${step === 'style' ? 'feel' : step}`}>
      <div className="someone-progress" role="progressbar" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={at + 1} aria-label={t('someone.step', { at: at + 1, count: steps.length })}>
        {steps.map((s, i) => <span key={s} className={i <= at ? 'on' : undefined} />)}
      </div>
      <p className="someone-count">{t('someone.step', { at: at + 1, count: steps.length })}</p>
      {answers.length > 0 && (
        <div className="someone-answers" role="group" aria-label={t('someone.answers')}>
          {answers.map((a) => (
            <button key={a.step} type="button" className="someone-answer" disabled={off} onClick={() => setStep(a.step)}>
              {a.text}<svg className="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
          ))}
        </div>
      )}
      <div className="someone-step">{body}</div>
      {error && problem(error)}
      <div className="ask-panel-foot">
        <p className="ask-panel-note">{note}</p>
        {action}
      </div>
    </section>
  );
}
