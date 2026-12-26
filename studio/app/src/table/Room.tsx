// The room of the game table: scenes as large lit cards, how hard they play, ambience, effects and the faders. One
// set of parts, laid out for each kind of screen by table.css (a container query, so the same room fits the public
// page, the signed-in Board and a tablet on the table): a phone has the scenes on top and the rest in tabs under the
// thumb; a wide screen has everything at once. State: store.ts. Words: i18n/en/table.ts.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { STRENGTHS, type Strength } from '@shawarma/shared';
import { dir, t, type MessageKey } from '../i18n';
import { AMBIENCES } from './ambience/list';
import type { SceneView, TableView } from './doc';
import { Glyph } from './Glyph';
import { EFFECTS } from './sounds/effects';
import { ambienceOff, changedSince, getReady, openTable, playEffect, playScene, playTune, primeButton, sceneOf, setAmbience, setFaders, setFollow, setMix, setStrength, stepStrength, toggleMusic, useTable, warmEffects, type TableState } from './store';
import './table.css';

const Icon = ({ d, fill }: { d: string; fill?: boolean }) => <svg className="tb-ic" viewBox="0 0 24 24" aria-hidden="true" fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
const PLAY = 'M8 5l11 7-11 7z', STOP = 'M7 7h10v10H7z', FULL = 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', CHECK = 'M5 12.500l4.500 4.500L19 7.500', LOAD = 'M12 4v11M7.500 10.500 12 15l4.500-4.500M5 19.500h14';

/** The scenes' own lights, in the order of the board. */
const LIGHTS = 6;
/** What a level tap goes through: off, soft, half, full. */
const LEVELS = [0, 0.3, 0.6, 0.9];
const nextLevel = (now: number) => LEVELS[(LEVELS.reduce((best, l, i) => (Math.abs(l - now) < Math.abs(LEVELS[best] - now) ? i : best), 0) + 1) % LEVELS.length];
export type Tab = 'scenes' | 'ambience' | 'effects' | 'sound';

/** Keys while the room is on screen: 1 to 9 a scene, Space, arrows; letters play the effects in order. */
const EFFECT_KEYS = ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK'];
function useKeys(view: TableView, on: boolean) {
  useEffect(() => {
    if (!on) return;
    const down = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement | null;
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || at?.closest('input:not([type=range]), textarea, select, [contenteditable], [role=dialog]')) return;
      const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
      const fx = EFFECT_KEYS.indexOf(e.code);
      if (digit) { const s = view.scenes[Number(digit[1]) - 1]; if (!s) return; void playScene(s.id); }
      else if (e.code === 'Space' && !e.repeat) toggleMusic();
      else if ((e.code === 'ArrowUp' || e.code === 'ArrowDown') && !at?.matches('input[type=range]')) stepStrength(e.code === 'ArrowUp' ? 1 : -1);
      else if (fx >= 0 && !e.repeat) playEffect(EFFECTS[fx]);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [view, on]);
}

function SceneCard({ s, i, b }: { s: SceneView; i: number; b: TableState }) {
  const on = b.scene === s.id, coming = b.next === s.id || b.starting === s.id, out = on && b.next !== null;
  const changed = on && changedSince(s);
  const tag = changed ? t('table.changed') : coming ? t('table.in') : on && !out ? t('table.on') : null;
  // the light along the foot of the card fills once in 8 bars, from the scene's own clock
  const loop = 8 / b.cps;
  const style = { '--tb-light': `var(--tb-light-${(i % LIGHTS) + 1})`, ...(on && !out ? { '--tb-loop': `${loop}s`, '--tb-at': `${-(((Date.now() - b.startMs) / 1000) % loop)}s` } : {}) } as CSSProperties;
  return (
    <button type="button" className={`tb-scene${on && !out ? ' on' : ''}${coming ? ' coming' : ''}${out ? ' out' : ''}`} style={style} data-scene={s.id}
      aria-pressed={on || coming} onClick={() => void playScene(s.id)}>
      <Glyph id={s.emblem} />
      <span className="tb-scene-words"><strong>{s.name}</strong><small>{s.hint}</small></span>
      {tag ? <span className="tb-tag">{tag}</span> : i < 9 && <kbd className="tb-key" aria-hidden="true">{i + 1}</kbd>}
      {on && !out && <i className="tb-run" key={`${b.startMs}`} aria-hidden="true" />}
    </button>
  );
}

function Fader({ name, value, onChange }: { name: string; value: number; onChange(v: number): void }) {
  return (
    <label className="tb-fader"><span>{name}</span>
      <input type="range" min={0} max={100} step={1} value={Math.round(value * 100)} dir={dir()} aria-label={t('table.level', { name })}
        style={{ '--tb-fill': `${Math.round(value * 100)}%` } as CSSProperties} onChange={(e) => onChange(Number(e.currentTarget.value) / 100)} />
    </label>
  );
}
const Switch = ({ on, name, set }: { on: boolean; name: string; set(on: boolean): void }) => <button type="button" className="tb-switch" role="switch" aria-checked={on} onClick={() => set(!on)}><i aria-hidden="true" />{name}</button>;

export function Room(props: {
  view: TableView;
  /** Above the scenes: the ready tables' names (the public page), or nothing. */
  picker?: ReactNode;
  /** More buttons at the top (the player link, themes…). */
  tools?: ReactNode;
  /** What opened over the room (a sheet). */
  over?: ReactNode;
  /** A line under the room's own (the public page's words). */
  title?: ReactNode;
  /** Keys act (not while the chat is in use next to it). */
  keys?: boolean;
  /** Full screen is offered. */
  full?: boolean;
  /** An extra panel under Sound. */
  more?: ReactNode;
  /** The themes' pads (Themes.tsx). */
  themes?: ReactNode;
  /** Words of the person's own are on it (a game night's names and notes): left out of the site's visit recordings. */
  own?: boolean;
}) {
  const { view } = props;
  const b = useTable();
  const [tab, setTab] = useState<Tab>('scenes');
  const [full, setFull] = useState(false);
  const root = useRef<HTMLElement>(null);
  useEffect(() => { openTable(view); }, [view]);
  useEffect(() => { const w = setTimeout(warmEffects, 1500); return () => clearTimeout(w); }, []);
  useKeys(view, props.keys !== false);
  useEffect(() => {
    const change = () => { if (!document.fullscreenElement) setFull(false); };
    document.addEventListener('fullscreenchange', change);
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);
  // full screen: the browser's own where it has one (not an iPhone), and the room over the page in every case
  const toggleFull = () => {
    const to = !full;
    setFull(to);
    if (to) void root.current?.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {}); else if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  };
  useEffect(() => { document.documentElement.classList.toggle('tb-is-full', full); return () => document.documentElement.classList.remove('tb-is-full'); }, [full]);

  const music = b.scene !== null || b.next !== null || b.starting !== null;
  const now = sceneOf(b.scene), next = sceneOf(b.next ?? b.starting);
  const idle = sceneOf(b.last);
  const title = b.scene && !b.next ? now?.name : next?.name ?? idle?.name ?? t('table.silent');
  const sub = b.error ?? (b.needsTap ? t('table.needsTap') : b.starting && !b.next && !b.scene ? t('table.loading') : (b.next ?? b.starting) && b.scene ? t('table.coming', { name: next?.name ?? '' }) : music ? now?.hint ?? next?.hint ?? '' : t('table.silentSub'));
  const note = (next ?? now ?? idle)?.note;
  const atHand = (next ?? now ?? idle ?? view.scenes[0])?.fx;
  const heat = music ? b.strength : 0;
  const ready = b.ready;

  const readyButton = (
    <button type="button" className={`tb-tool tb-ready ${ready.kind}`} onClick={() => void getReady()} disabled={ready.kind === 'loading'} title={ready.kind === 'ok' ? t('table.readyOkWhy') : ready.kind === 'failed' ? t('table.readyFailedWhy', { count: ready.missing }) : t('table.readyWhy')}
      style={ready.kind === 'loading' ? { '--tb-fill': `${Math.round((ready.done / ready.of) * 100)}%` } as CSSProperties : undefined}>
      <Icon d={ready.kind === 'ok' ? CHECK : LOAD} /><span>{ready.kind === 'ok' ? t('table.readyOk') : ready.kind === 'loading' ? t('table.readyBusy', { done: ready.done, of: ready.of }) : ready.kind === 'failed' ? t('table.readyFailed') : t('table.ready')}</span>
    </button>
  );
  const strength = (
    <div className="tb-heat" role="group" aria-label={t('table.strength')}>
      {STRENGTHS.map((s: Strength) => <button key={s} type="button" className={`tb-heat-${s}`} data-strength={s} aria-pressed={music && b.strength === s} disabled={!b.scene && !b.next} onClick={() => void setStrength(s)}>
        <i aria-hidden="true">{Array.from({ length: s }, (_, k) => <b key={k} />)}</i>{t(`table.strength.${s}` as MessageKey)}</button>)}
    </div>
  );
  const endings = (
    <div className="tb-endings" role="group" aria-label={t('table.endings')}>
      {(['win', 'lose'] as const).map((w) => <button key={w} type="button" className={`tb-end ${w}`} aria-pressed={b.tune?.id === w} disabled={!b.scene && !b.next} onClick={() => void playTune({ kind: 'ending', which: w })}>{t(w === 'win' ? 'table.win' : 'table.lose')}</button>)}
    </div>
  );
  const ambOn = AMBIENCES.some((a) => b.amb[a] > 0);

  return (
    <section ref={root} className={`tb${full ? ' full' : ''}${props.own ? ' rr-block' : ''}`} data-tab={tab} data-heat={heat} data-table={view.id} aria-label={t('table.name')}>
      <header className="tb-top">
        {props.title ?? <h2 className="tb-title">{view.name}</h2>}
        <div className="tb-tools">{props.tools}{readyButton}
          {props.full !== false && <button type="button" className="tb-tool tb-fullb" aria-label={full ? t('table.fullOff') : t('table.full')} aria-pressed={full} onClick={toggleFull}><Icon d={FULL} /></button>}</div>
      </header>
      {props.picker}
      <div className="tb-body">
        <div className="tb-play" ref={primeButton}>
          <div className="tb-scenes" role="group" aria-label={t('table.scenes')} data-count={view.scenes.length}>
            {view.scenes.map((s, i) => <SceneCard key={s.id} s={s} i={i} b={b} />)}
          </div>
          <div className="tb-dock">
            <div className="tb-now">
              <button type="button" className={`tb-round${music ? ' on' : ''}`} aria-label={music ? t('table.off') : t('table.playScene', { name: (idle ?? view.scenes[0])?.name ?? '' })} onClick={toggleMusic}><Icon d={music ? STOP : PLAY} fill /></button>
              <div className="tb-now-words" role="status"><strong>{title}</strong><small className={b.error ? 'bad' : undefined}>{sub}</small></div>
              {endings}
            </div>
            {note && <p className="tb-note"><b>{t('table.note')}</b> {note}</p>}
            {strength}
            {atHand && atHand.length > 0 && <div className="tb-cues" role="group" aria-label={t('table.cues')}>
              {atHand.map((f) => <button key={f} type="button" data-cue={f} onPointerDown={(e) => { if (e.button === 0) playEffect(f); }} onClick={(e) => { if (e.detail === 0) playEffect(f); }}><Glyph id={f} /><span>{t(`table.fx.${f}` as MessageKey)}</span></button>)}</div>}
          </div>
        </div>
        <div className="tb-side">
          <section className="tb-panel tb-amb" data-panel="ambience" aria-label={t('table.ambience')}>
            <header><h3>{t('table.ambience')}</h3><button type="button" className="tb-quiet" disabled={!ambOn} onClick={ambienceOff}>{t('table.ambienceOff')}</button></header>
            <div className="tb-tiles">
              {AMBIENCES.map((a) => { const l = b.amb[a]; const name = t(`table.amb.${a}` as MessageKey); return (
                <button key={a} type="button" className="tb-tile" data-amb={a} aria-pressed={l > 0} aria-label={l > 0 ? `${name}, ${Math.round(l * 100)}%` : name} onClick={() => setAmbience(a, nextLevel(l))}>
                  <Glyph id={a} /><span>{name}</span><i className="tb-level" aria-hidden="true">{[0.2, 0.5, 0.8].map((x) => <b key={x} className={l >= x ? 'on' : undefined} />)}</i></button>); })}
            </div>
            <Switch on={b.follow} name={t('table.follow')} set={setFollow} />
          </section>
          {props.themes}
          <section className="tb-panel tb-fx" data-panel="effects" aria-label={t('table.effects')}>
            <header><h3>{t('table.effects')}</h3></header>
            <div className="tb-tiles">
              {EFFECTS.map((f) => <button key={f} type="button" className={`tb-tile${atHand?.includes(f) ? ' hand' : ''}`} data-fx={f} title={atHand?.includes(f) ? t('table.cues') : undefined} onPointerDown={(e) => { if (e.button === 0) playEffect(f); }} onClick={(e) => { if (e.detail === 0) playEffect(f); }}><Glyph id={f} /><span>{t(`table.fx.${f}` as MessageKey)}</span></button>)}
            </div>
          </section>
          <section className="tb-panel tb-mix" data-panel="sound" aria-label={t('table.sound')}>
            <header><h3>{t('table.sound')}</h3></header>
            <Fader name={t('table.fader.music')} value={b.mix.level} onChange={(level) => setMix({ level })} />
            <Fader name={t('table.fader.ambience')} value={b.faders.ambience} onChange={(ambience) => setFaders({ ambience })} />
            <Fader name={t('table.fader.effects')} value={b.faders.effects} onChange={(effects) => setFaders({ effects })} />
            <div className="tb-switches"><Switch on={b.mix.voice} name={t('table.voice')} set={(voice) => setMix({ voice })} /><Switch on={b.mix.dark} name={t('table.dark')} set={(dark) => setMix({ dark })} /><Switch on={!b.mix.drumsOff} name={t('table.drums')} set={(on) => setMix({ drumsOff: !on })} /></div>
            {props.more}
          </section>
        </div>
        <nav className="tb-tabs" aria-label={t('table.name')}>
          {(['scenes', 'ambience', 'effects', 'sound'] as const).map((x) => <button key={x} type="button" aria-pressed={tab === x} onClick={() => setTab(x)}>{t(`table.${x}` as MessageKey)}{x === 'ambience' && ambOn && <i aria-hidden="true" />}</button>)}
        </nav>
      </div>
      {props.over}
    </section>
  );
}
