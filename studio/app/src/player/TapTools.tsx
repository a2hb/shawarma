// The tap controls in the player (shared/trackTaps.ts makes the edits, player/trackTaps.ts plays and saves them):
// Tempo and Key as steps, each part's sound and level, and Undo. A control a track cannot take is not drawn.
import { useEffect, useId, useRef, useState } from 'react';
import { KEY_MAX, KEY_MIN, LEVEL_STEP, tempoStep, type TrackControls, type TrackPart, type TrackTap } from '@shawarma/shared';
import { useModalFocus } from '../shell/dialog';
import { soundLabel } from '../songs/tapWords';
import { nameWords } from './partName';
import { lang, t } from '../i18n';

/** What the player needs to offer the taps (App makes it; none while the track shown is not the one to change). */
export interface TapTools {
  controls: TrackControls;
  /** What Undo takes back; null: nothing. */
  undo: string | null;
  onUndo(): void;
  tap(tap: TrackTap, label: string): void;
  /** The part heard alone. */
  solo: string | null;
  setSolo(part: string | null): void;
  /** The code with one tap, to hear before keeping it; null: not possible. */
  tried(tap: TrackTap): string | null;
  /** Plays code from the next bar line in place of what plays (null: the track as it is). */
  hear(code: string | null): void;
  /** The player starts a playback of its own. */
  started(): void;
}

const Icon = (p: { d: string }) => <svg className="ic ic-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={p.d} /></svg>;
const MINUS = 'M3.5 8h9';
const PLUS = 'M8 3.5v9M3.5 8h9';
const DOWN = 'M4.5 6.5 8 10l3.5-3.5';
const BACK = 'M6 3.5 3 6.5l3 3M3.5 6.5H10a3 3 0 0 1 0 6H7';

/** +2, −3; the key the track was made in has its own word. */
const keyText = (at: number) => (at === 0 ? t('studio.taps.keyOwn') : `${at > 0 ? '+' : '−'}${Math.abs(at)}`);

/** A sound's name in the lists: the known ones by their name; another by its own words ("Pizzicato strings"). */
export function tapSound(id: string | null): string {
  if (id === null) return t('studio.taps.mixedKits');
  const known = soundLabel(id);
  if (lang() === 'ar') return /[\u0600-\u06FF]/.test(known) ? known : t('studio.taps.currentSound');
  if (!id.startsWith('gm_') || KNOWN.has(id)) return known;
  const words = nameWords(id).filter((w) => !/^\d+$/.test(w)).join(' ');
  return words.charAt(0).toLocaleUpperCase() + words.slice(1);
}
const KNOWN = new Set(['gm_acoustic_guitar_nylon', 'gm_flute', 'gm_string_ensemble_1', 'gm_vibraphone', 'gm_choir_aahs', 'gm_drawbar_organ', 'gm_pad_warm', 'gm_acoustic_bass',
  'gm_electric_bass_finger', 'gm_slap_bass_1', 'gm_synth_bass_1', 'gm_cello', 'gm_epiano1', 'gm_violin', 'gm_trumpet', 'gm_marimba']);

function Stepper(p: { name: string; value: string; less: string; more: string; onLess?(): void; onMore?(): void }) {
  return (
    <div className="tap-step" role="group" aria-label={p.name}>
      <span className="tap-label">{p.name}</span>
      <div className="tap-step-row">
        <button type="button" className="btn btn-outline btn-icon" aria-label={p.less} title={p.less} disabled={!p.onLess} onClick={p.onLess}><Icon d={MINUS} /></button>
        <output className="tap-step-value"><bdi>{p.value}</bdi></output>
        <button type="button" className="btn btn-outline btn-icon" aria-label={p.more} title={p.more} disabled={!p.onMore} onClick={p.onMore}><Icon d={PLUS} /></button>
      </div>
    </div>
  );
}

/** Tempo and Key; nothing when the track takes neither. */
export function TrackSteps({ tools }: { tools: TapTools }) {
  const { tempo, key } = tools.controls;
  if (!tempo && !key) return null;
  const toBpm = (dir: 1 | -1) => {
    const bpm = tempo ? tempoStep(tempo.bpm, dir) : 0;
    return tempo && bpm >= tempo.min && bpm <= tempo.max ? () => tools.tap({ kind: 'tempo', bpm }, t('studio.taps.did.tempo', { bpm })) : undefined;
  };
  const toKey = (dir: 1 | -1) => {
    const at = key ? key.at + dir : 0;
    if (!key || at < Math.min(KEY_MIN, key.min) || at > Math.max(KEY_MAX, key.max)) return undefined;
    return () => tools.tap({ kind: 'key', at }, at === 0 ? t('studio.taps.did.keyOwn') : t('studio.taps.did.key', { key: keyText(at) }));
  };
  return (
    <div className="tap-steps">
      {tempo && <Stepper name={t('studio.taps.tempo')} value={t('studio.taps.bpm', { bpm: Math.round(tempo.bpm) })} less={t('chat.pass.slower')} more={t('chat.pass.faster')} onLess={toBpm(-1)} onMore={toBpm(1)} />}
      {key && <Stepper name={t('studio.taps.key')} value={keyText(key.at)} less={t('studio.taps.keyDown')} more={t('studio.taps.keyUp')} onLess={toKey(-1)} onMore={toKey(1)} />}
    </div>
  );
}

/** Undo for the last tap. Its place is kept while there is nothing to undo, so nothing moves when it comes. */
export function TapUndo({ tools }: { tools: TapTools }) {
  return (
    <>
      <button type="button" className="btn btn-outline tap-undo" disabled={!tools.undo} data-off={tools.undo ? undefined : ''}
        aria-label={tools.undo ? t('studio.taps.undoWhat', { what: tools.undo }) : t('studio.taps.undo')} title={tools.undo ? t('studio.taps.undoWhat', { what: tools.undo }) : undefined} onClick={tools.onUndo}>
        <Icon d={BACK} />{t('studio.taps.undo')}
      </button>
      <span className="visually-hidden" role="status">{tools.undo ?? ''}</span>
    </>
  );
}

/** A part's level: it follows the finger and is set when it is let go. */
function Level(p: { name: string; level: NonNullable<TrackPart['level']>; words: boolean; onLevel(at: number): void }) {
  const [held, setHeld] = useState<number | null>(null);
  const el = useRef<HTMLInputElement>(null);
  const commit = useRef(p.onLevel);
  commit.current = (at) => { setHeld(null); if (at !== p.level.at) p.onLevel(at); };
  const moved = useRef(false);
  useEffect(() => {
    const x = el.current!;
    // the browser's own `change` (a release, a key): React's onChange is every step of the move. A finger lifted in
    // WebKit can end the move with none (PlayerView's seek line has the same guard)
    const done = () => { if (!moved.current) return; moved.current = false; commit.current(Number(x.value)); };
    const lifted = () => window.setTimeout(done, 0);
    x.addEventListener('change', done);
    x.addEventListener('pointerup', lifted);
    x.addEventListener('touchend', lifted);
    return () => { x.removeEventListener('change', done); x.removeEventListener('pointerup', lifted); x.removeEventListener('touchend', lifted); };
  }, []);
  useEffect(() => { setHeld(null); }, [p.level.at]);
  const at = held ?? p.level.at;
  const { min, max } = p.level;
  return (
    <div className="tap-level">
      {p.words && <span className="tap-label" aria-hidden="true">{t('studio.taps.level')}</span>}
      <div className="player-seek-track">
        <input ref={el} type="range" className="tap-level-input" min={min} max={max} step={min % LEVEL_STEP || p.level.at % LEVEL_STEP ? 1 : LEVEL_STEP} value={at}
          aria-label={t('studio.taps.levelOf', { name: p.name })} aria-valuetext={`${at}%`} style={{ ['--seek' as string]: (at - min) / (max - min) }}
          onChange={(e) => { if (e.nativeEvent.type === 'input') { moved.current = true; setHeld(Number(e.currentTarget.value)); } }} />
      </div>
      <span className="tap-level-value"><bdi dir="ltr">{at}%</bdi></span>
    </div>
  );
}

/** A part's sound and level. `words`: with a label before each (a laptop's strip under the lanes). */
export function PartTools(p: { tools: TapTools; part: TrackPart; name: string; words?: boolean; open: boolean; onSound(): void }) {
  const { part, tools, name } = p;
  const sound = part.swap && tapSound(part.swap.current);
  return (
    <>
      {part.swap && (
        <div className="tap-sound">
          {p.words && <span className="tap-label" aria-hidden="true">{t('studio.taps.sound')}</span>}
          <button type="button" className="btn btn-outline tap-sound-button" aria-haspopup="dialog" aria-expanded={p.open} aria-label={t('studio.taps.soundOf', { name, sound: sound! })} onClick={p.onSound}>
            <span>{sound}</span><Icon d={DOWN} />
          </button>
        </div>
      )}
      {part.level && <Level key={part.id} name={name} level={part.level} words={Boolean(p.words)} onLevel={(at) => tools.tap({ kind: 'level', part: part.id, at }, t('studio.taps.did.level', { name, percent: at }))} />}
    </>
  );
}

/**
 * The sounds that suit a part. A tap plays the track with that sound at once; "Keep this sound" makes it the track's,
 * and closing goes back to the sound it had. On a phone a sheet at the foot, on a laptop a panel over the strip.
 */
export function SoundPicker(p: { tools: TapTools; part: TrackPart; name: string; phone?: boolean; hear(code: string): void; onClose(kept: boolean): void }) {
  const { part, tools, name } = p;
  const swap = part.swap!;
  const [to, setTo] = useState(swap.current);
  const box = useRef<HTMLDivElement>(null);
  const title = useId();
  const cancel = () => p.onClose(false);
  useModalFocus(box, cancel, { preventScroll: true, initial: () => box.current?.querySelector<HTMLElement>('[aria-pressed="true"]') });
  const pick = (id: string) => {
    if (id === to) return;
    const code = tools.tried({ kind: 'sound', part: part.id, to: id });
    if (code === null) return;
    setTo(id);
    p.hear(code);
  };
  const keep = () => {
    if (to !== null && to !== swap.current) tools.tap({ kind: 'sound', part: part.id, to }, t('studio.taps.did.sound', { name, sound: tapSound(to) }));
    p.onClose(true);
  };
  return (
    <>
      <div className={p.phone ? 'drawer-scrim' : 'tap-picker-scrim'} aria-hidden="true" onClick={cancel} />
      <div ref={box} className={p.phone ? 'action-sheet tap-picker' : 'tap-picker tap-picker-panel'} role="dialog" aria-modal="true" aria-labelledby={title}>
        {p.phone && <span className="action-sheet-grab" aria-hidden="true" />}
        <h3 id={title}>{t('studio.taps.soundTitle', { name })}</h3>
        <p>{t('studio.taps.tapToHear')}</p>
        <div className="tap-picker-list">
          {swap.options.map((id) => (
            <button key={id} type="button" className="tap-option" aria-pressed={id === to} onClick={() => pick(id)}>{tapSound(id)}</button>
          ))}
        </div>
        <div className="tap-picker-foot">
          <button type="button" className="btn btn-primary" disabled={to === swap.current} onClick={keep}>{t('studio.taps.keep')}</button>
          <button type="button" className="btn btn-outline" onClick={cancel}>{t('studio.taps.cancel')}</button>
        </div>
      </div>
    </>
  );
}
