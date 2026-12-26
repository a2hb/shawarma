// The song panel with Show code off: an audio player. Transport and now playing on top, the sections as a
// ruler, and each part as a track lane showing where it plays, with Mute and Solo (shared/parts.ts). With `tools` (the
// tap controls, TapTools.tsx) Mute, a part's sound and level, the tempo and the key are edits of the track, saved like
// any other; Solo is only heard. Without them Mute too only changes what is played. A change Shawarma proposes
// shows at the foot (Before / After, Undo / Keep) when the chat offers one. On a phone (`list`) it is the track's
// sheet: the title, Play with the seek line, and the parts as a list named sound first, with Mute and Solo in words.
import { type Dispatch, type ReactNode, type SetStateAction, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fromProgram, muteParts, partChanges, partLanes, sceneLabel, soloPartCode, type InspectReport } from '@shawarma/shared';
import { DEFAULT_CPS, describeTempo, readTempo } from '../editor/tempo';
import { getRuntime } from '../runtime/client';
import { partName, partNames } from './partName';
import { SectionName } from './SectionName';
import { trackPicture } from '../songs/parts';
import { TrackOrb } from '../songs/TrackOrb';
import { PartTools, SoundPicker, TapUndo, TrackSteps, type TapTools } from './TapTools';
import './player.css';
import './tapTools.css';   // (after player.css: some of its rules are the same weight)
import { t } from '../i18n';

export interface PlayerViewProps {
  name: string;
  /** The album the track is in, shown above its name. */
  album?: string | null;
  code: string;
  report: InspectReport | null;
  playing: boolean;
  play(code: string): Promise<void>;
  stop(): void;
  onError(e: unknown): void;
  /** A proposed change to decide on (Before / After, Reject / Keep), from the chat. */
  change?: ReactNode;
  /**
   * The song with that change: while it is on offer, Play, the sections, Mute and Solo play it (the newest
   * music is what you came to hear; Before plays the song without it).
   */
  changeCode?: string;
  /** The check of `changeCode` (its sections), once it is in. */
  changeReport?: InspectReport | null;
  /**
   * The proposed song is drawn (After, and by default while the change is on offer), its new, changed and
   * removed parts marked; false (Before): the song as it is.
   */
  changeShown?: boolean;
  /** A phone's track sheet: no lanes; the parts as a list with Mute and Solo in words. */
  list?: boolean;
  /** The track's version number (the sheet's line under the title), when known. */
  version?: number | null;
  /** The place a pause keeps (a cycle), or null: shown while stopped, and Play plays on from it. */
  pausedAt?: number | null;
  /** The place the running playback began from, when it did not begin here (the top pill played on from a pause). */
  playingFrom?: number | null;
  /** Pause instead of Stop (a phone's sheet): keeps the place (`pausedAt`). */
  pause?(place: number): void;
  /** A play from here that shifts the song by this many cycles (the clock runs on): the place of a later pause counts it. */
  onShift?(cycles: number): void;
  /** With sound locked (an iPhone before its first tap on a Play) a seek only moves the place: playing would be refused. */
  soundLocked?(say?: boolean): boolean;
  /** The round Play while stopped (a phone lays the song runtime over it on WebKit, client.ts primeOver); keep it stable. */
  playButton?(el: HTMLButtonElement | null): void;
  /** What the parts are drawn from is still coming (the stored chat with its waiting change, the track's map): only the
   * head shows, and the rest paints once, all at once (it came in pieces and the rows jumped). At most WAIT_MS. */
  waiting?: boolean;
  /**
   * A phone's chat screen, thumb first: the play bar docked on the message box (Play, the name, the time, the seek
   * line, More), and the picture of the parts, drawn into `strip` (a place in the chat).
   */
  thumb?: {
    strip: HTMLElement | null;
    /** The name and time open the track's sheet. */
    onOpenTrack(): void;
    /** Play, as the phone plays (on from a pause, App phonePlay); a place the seek line holds is played from here. */
    onPlay(): void;
    /** The More button, at the end of the bar. */
    more: ReactNode;
    /** A change landed: the review bar takes the play bar's place (it brings its own Play). */
    review?: ReactNode;
  };
  /**
   * Where the playback began, kept outside this view: a phone shows the track twice (the chat's play bar and the
   * track's sheet), and both follow the same place.
   */
  place?: [PlayPlace, Dispatch<SetStateAction<PlayPlace>>];
  /** The tap controls that change the track; none: not now (the version before is shown, nothing to change). */
  tools?: TapTools;
}

/** Where the last Play started (a cycle of the track), and the runtime's clock (cycles) at that moment. */
export interface PlayPlace { from: number; base: number }

const WAIT_MS = 4000;

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

export function PlayerView(props: PlayerViewProps) {
  const [waitedOut, setWaitedOut] = useState(false);
  useEffect(() => {
    if (!props.waiting) { setWaitedOut(false); return; }
    const timer = setTimeout(() => setWaitedOut(true), WAIT_MS);
    return () => clearTimeout(timer);
  }, [props.waiting]);
  const waiting = Boolean(props.waiting) && !waitedOut;
  // what is drawn and played: the proposal (After, the default while one is offered) or the song as it is (Before)
  const proposal = props.changeCode !== undefined && props.changeShown !== false;
  const song = proposal ? props.changeCode! : props.code;
  const lanes = useMemo(() => partLanes(song), [song]);
  const orb = useMemo(() => trackPicture(song), [song]);
  const marks = useMemo(() => (proposal ? partChanges(props.code, song) : null), [proposal, props.code, song]);
  const [muted, setMuted] = useState<Set<string>>(new Set());
  const [ownSolo, setOwnSolo] = useState<string | null>(null);
  const tools = props.tools;
  const solo = tools ? tools.solo : ownSolo;
  const tapParts = useMemo(() => new Map((tools?.controls.parts ?? []).map((p) => [p.id, p])), [tools?.controls]);
  // the part whose sound is being picked, and whether trying the sounds started the playback
  const [picking, setPicking] = useState<string | null>(null);
  const triedFrom = useRef(false);
  // a laptop: the part picked with a click, the one that shows Mute and Only this (a part muted or alone keeps them)
  const [picked, setPicked] = useState<string | null>(null);
  // where the last Play started (a cycle), and how far it has played since (cycles), for the playhead
  const ownPlace = useState<PlayPlace>({ from: props.playingFrom ?? 0, base: 0 });
  const [{ from, base }, setPlace] = props.place ?? ownPlace;
  useEffect(() => { if (props.playingFrom !== null && props.playingFrom !== undefined) setPlace({ from: props.playingFrom, base: 0 }); }, [props.playingFrom]);
  // a seek while the sound is locked: the place Play starts from (no sound can start without that tap)
  const [held, setHeld] = useState<number | null>(null);
  const [played, setPlayed] = useState(0);
  // `base`, the runtime's clock (cycles) when this playback started: a jump while the song plays keeps the runtime's
  // clock running (a live swap), so the program is shifted from that clock, and the playhead counts from it
  const clockRef = useRef(0);
  const tempo = readTempo(song);
  const cps = tempo?.cps ?? DEFAULT_CPS;
  const { bpm } = describeTempo(cps);
  // the proposal's own sections once its check is in (until then the song's, which it mostly shares)
  const map = (proposal ? props.changeReport?.map ?? props.report?.map : props.report?.map) ?? null;
  const oldLabels = useMemo(() => new Set((props.report?.map?.sections ?? []).map((s) => s.label)), [props.report]);
  const sections = map?.sections ?? [];
  const total = map?.totalCycles ?? 0;

  // parts that no longer exist (the code changed) are not muted or soloed any more
  useEffect(() => {
    const ids = new Set(lanes.parts.map((p) => p.id));
    setMuted((m) => { const k = new Set([...m].filter((id) => ids.has(id))); return k.size === m.size ? m : k; });
    setOwnSolo((s) => (s && ids.has(s) ? s : null));
    if (tools?.solo && !ids.has(tools.solo)) tools.setSolo(null);
    setPicked((s) => (s && ids.has(s) ? s : null));
  }, [lanes]);
  // stopped: the next playback is from the start unless a seek here says where (a change that lands and plays, the
  // toolbar's Play): the place of the last seek is forgotten, or the line would stand that far from the sound
  useEffect(() => { if (!props.playing) { setPlayed(0); setPlace((p) => (p.from || p.base ? { from: 0, base: 0 } : p)); clockRef.current = 0; } }, [props.playing]);
  useEffect(() => getRuntime().on('activeHaps', (m) => { if (m.time > 0) { clockRef.current = m.time; setPlayed(m.time); } }), []);

  // a view that goes takes its Solo along: nothing would say that only one part is heard
  const toolsRef = useRef(tools);
  toolsRef.current = tools;
  const thumb = Boolean(props.thumb);
  useEffect(() => () => { if (!thumb) toolsRef.current?.setSolo(null); }, [thumb]);

  const silent = (m: Set<string>, s: string | null) => (s ? new Set(lanes.parts.filter((p) => p.id !== s).map((p) => p.id)) : m);
  /** The song's cycle under the playhead now. */
  const position = () => (total > 0 ? (((from + Math.max(0, played - base)) % total) + total) % total : 0);
  const start = (cycle: number, m = muted, s = solo, of = song) => {
    setHeld(null);
    tools?.started();
    const code = s ? soloPartCode(of, s) : m.size ? muteParts(of, m) : of;
    // from silence the runtime starts its clock at 0; while playing it keeps counting, so shift by where it is
    const now = props.playing ? clockRef.current : 0;
    setPlace({ from: cycle, base: now });
    setPlayed(now);
    const shift = cycle - now;
    props.onShift?.(shift);
    props.play(shift !== 0 ? fromProgram(code, shift) : code).catch(props.onError);
  };
  const isMuted = (id: string) => muted.has(id) || Boolean(tapParts.get(id)?.muted);
  /** The last part that plays stays on: a saved track is never silent. */
  const lastOn = (id: string) => Boolean(tools && !isMuted(id) && tapParts.size > 0 && [...tapParts.keys()].every((x) => x === id || isMuted(x)));
  const toggleMute = (id: string, name: string) => {
    const part = tapParts.get(id);
    if (tools && part?.canMute) { tools.tap({ kind: 'mute', part: id, on: !part.muted }, t(part.muted ? 'studio.taps.did.unmute' : 'studio.taps.did.mute', { name })); return; }
    const next = new Set(muted);
    if (next.has(id)) next.delete(id); else next.add(id);
    setMuted(next);
    if (props.playing) start(position(), next, solo);
  };
  const toggleSolo = (id: string) => {
    const next = solo === id ? null : id;
    if (tools) { tools.setSolo(next); return; }
    setOwnSolo(next);
    if (props.playing) start(position(), muted, next);
  };
  const at = props.playing && total > 0 ? position() : null;
  // the seek line: where it is being dragged to (null: it follows the song), and the place under the pointer
  const [dragging, setDragging] = useState<number | null>(null);
  const [hover, setHover] = useState<{ cycle: number; x: number } | null>(null);
  // the line's input as it is on the page now: it is taken away and put back (the parts wait for a change's map, a
  // phone's review bar takes the play bar's place), and each new one needs the listener below
  const [seekEl, setSeekEl] = useState<HTMLInputElement | null>(null);
  const moved = useRef(false);   // the line was moved and not yet let go
  const sectionAt = (cycle: number) => sections.find((s) => cycle >= s.startCycle && cycle < s.startCycle + s.cycles);
  // a move is played when it is let go (the input's change event: release, a key, a click), not on every step
  const startRef = useRef(start);
  startRef.current = start;
  useEffect(() => {
    const el = seekEl;
    if (!el) { moved.current = false; setDragging(null); return; }   // the line went while it was held: nothing holds it now
    // exactly where it was let go
    const commit = () => {
      moved.current = false;
      setDragging(null);
      const place = Math.max(0, Math.min(total - 0.01, Number(el.value)));
      if (props.soundLocked?.()) { setHeld(place); return; }   // the frame over Play takes the tap; then it plays from here
      startRef.current(place);
    };
    // a finger lifted in WebKit can end the move with no `change` (seen with a touch in headless WebKit as an iPhone):
    // the line stood where it was dropped and the track played on. The lift itself plays from there then
    const lifted = () => window.setTimeout(() => { if (moved.current && el.isConnected) commit(); }, 0);
    el.addEventListener('change', commit);
    el.addEventListener('pointerup', lifted);
    el.addEventListener('touchend', lifted);
    return () => { el.removeEventListener('change', commit); el.removeEventListener('pointerup', lifted); el.removeEventListener('touchend', lifted); };
  }, [seekEl, total]);
  const pct = (cycle: number) => `${(cycle / total) * 100}%`;
  const off = solo ? silent(muted, solo) : new Set(lanes.parts.filter((p) => isMuted(p.id)).map((p) => p.id));
  const heardOnly = solo !== null || muted.size > 0;   // what plays is not what is saved: a line says so
  const note = solo !== null && tools ? t('studio.taps.soloNote') : t('studio.player.mutedNote');
  /** A sound tried in the picker: in place of what plays, or from where the part comes in. */
  const hearTried = (id: string, code: string) => {
    if (props.soundLocked?.(true)) return;
    const i = lanes.parts.findIndex((p) => p.id === id);
    const here = sections.findIndex((s) => { const c = props.playing ? position() : resting; return c >= s.startCycle && c < s.startCycle + s.cycles; });
    const first = sections.findIndex((_, k) => lanes.plays[i]?.[k]);
    const playsHere = here < 0 || first < 0 || Boolean(lanes.plays[i]?.[here]);
    if (props.playing && playsHere) { tools!.hear(code); return; }
    if (!props.playing) triedFrom.current = true;
    start(playsHere ? resting : sections[first].startCycle, muted, solo, code);
  };
  const closePicker = (kept: boolean) => {
    setPicking(null);
    if (!kept) { if (triedFrom.current) props.stop(); else tools?.hear(null); }
    triedFrom.current = false;
  };
  const pickPart = picking !== null ? tapParts.get(picking) : undefined;
  const picker = tools && pickPart?.swap && (
    <SoundPicker key={picking} tools={tools} part={pickPart} name={partNames(lanes.parts)[lanes.parts.findIndex((p) => p.id === picking)]?.sound ?? pickPart.name} phone={props.list}
      hear={(code) => hearTried(pickPart.id, code)} onClose={closePicker} />
  );

  const resting = held ?? props.pausedAt ?? 0;   // where the seek line stands, and Play starts, while stopped
  const shown = dragging ?? at ?? resting;
  const laneNames = partNames(lanes.parts);
  const playButton = (
    <button ref={props.playing ? undefined : props.playButton} className={`player-play${props.playing ? ' on' : ''}`} aria-label={props.playing ? t(props.pause ? 'studio.phone.pause' : 'studio.player.stop') : t('studio.player.play')}
      onClick={() => {
        if (props.playing) { if (props.pause) props.pause(position()); else props.stop(); return; }
        // (an iPhone: only a tap that came through the frame over this button may start the sound)
        if (props.soundLocked?.(true)) return;
        if (props.thumb && held === null) { props.thumb.onPlay(); return; }
        start(resting);
      }}>
      {props.playing && props.pause
        ? <svg className="ic ic-5" viewBox="0 0 20 20" aria-hidden="true"><rect x="5.5" y="4.5" width="3" height="11" rx="1" fill="currentColor" /><rect x="11.5" y="4.5" width="3" height="11" rx="1" fill="currentColor" /></svg>
        : props.playing
        ? <svg className="ic ic-5" viewBox="0 0 20 20" aria-hidden="true"><rect x="5" y="5" width="10" height="10" rx="1.5" fill="currentColor" /></svg>
        : <svg className="ic ic-5" viewBox="0 0 20 20" aria-hidden="true"><path d="M6.5 4.2v11.6L16 10z" fill="currentColor" /></svg>}
    </button>
  );
  const seekInput = map && total > 0 && (
    <input ref={setSeekEl} type="range" className="player-seek-input" min={0} max={total} step="any"
      value={shown} aria-label={t('studio.player.position')}
      aria-valuetext={`${clock(shown / cps)}${sectionAt(shown) ? `, ${sectionAt(shown)!.label}` : ''}`}
      style={{ ['--seek' as string]: shown / total }}
      // only a real move holds the line. When it is let go the browser's own `change` comes here too, after the
      // commit above, if the place React last wrote reads back shorter from the input (a range keeps 15 digits):
      // holding again then left the line standing still while the track played on
      onChange={(e) => { if (e.nativeEvent.type === 'input') { moved.current = true; setDragging(Number(e.currentTarget.value)); } }}
      onKeyDown={(e) => {
        // the arrow keys move a bar at a time (the line itself moves smoothly with the song)
        const by = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
        if (!by) return;
        e.preventDefault();
        const place = Math.max(0, Math.min(total - 1, Math.floor(dragging ?? at ?? 0) + by));
        if (props.soundLocked?.()) { setHeld(place); return; }
        startRef.current(place);
      }}
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
        setHover({ cycle: Math.floor(f * total), x: f });
      }}
      onPointerLeave={() => setHover(null)} />
  );
  // `soloWord`: the word on the second button (a phone says Solo; a laptop's picked part says Only this)
  const muteButtons = (p: { id: string }, name: string, words: boolean, soloWord = t('studio.player.soloWord')) => <>
    <button className="player-ms" aria-pressed={isMuted(p.id)} aria-label={t('studio.player.mute', { name })} title={isMuted(p.id) ? t('studio.player.hearAgain', { name }) : t('studio.player.mute', { name })}
      disabled={lastOn(p.id)} onClick={() => toggleMute(p.id, name)}>{words ? t('studio.player.muteWord') : 'M'}</button>
    <button className="player-ms solo" aria-pressed={solo === p.id} aria-label={t('studio.player.solo', { name })} title={solo === p.id ? t('studio.player.hearAll') : t('studio.player.hearAlone', { name })}
      onClick={() => toggleSolo(p.id)}>{words ? soloWord : 'S'}</button>
  </>;

  if (props.thumb) {
    const th = props.thumb;
    const names = partNames(lanes.parts);
    // the picture of the parts (the laptop player's lanes, small): a part of the track is one tall column to tap, its
    // name on top, and the track plays from there
    const strip = lanes.parts.length > 0 && (
      <section className="phone-strip" aria-label={t('studio.player.partsOf')}>
        <div className="player-arrange">
          {sections.length > 0 && <div className="player-row player-ruler" aria-hidden="true"><span className="player-row-head" /><div className="player-track" /></div>}
          <div className="player-lanes">
            {lanes.parts.map((p, i) => {
              const mark = marks?.added.has(p.name) ? 'new' : marks?.changed.has(p.name) ? 'changed' : null;
              return (
                <div key={p.id} className={`player-row player-lane${off.has(p.id) ? ' quiet' : ''}${mark ? ` is-${mark}` : ''}`} style={{ ['--lane' as string]: `var(--track-${(i % 6) + 1})` }}>
                  <div className="player-row-head"><span className="player-lane-name">{names[i].sound}</span></div>
                  <div className="player-track">
                    {mark && <span className="player-badge">{mark === 'new' ? t('studio.player.new') : t('studio.player.changed')}</span>}
                    {sections.length > 0
                      ? sections.map((s, k) => lanes.plays[i]?.[k] && <span key={s.index} className="player-block" style={{ left: pct(s.startCycle), width: pct(s.cycles) }} />)
                      : <span className="player-block player-block-whole" />}
                  </div>
                </div>
              );
            })}
            {marks?.removed.map((p) => (
              <div key={`removed:${p.name}`} className="player-row player-lane is-removed">
                <div className="player-row-head"><span className="player-lane-name">{partName(p).sound}</span></div>
                <div className="player-track"><span className="player-badge">{t('studio.player.removed')}</span></div>
              </div>
            ))}
          </div>
          {sections.length > 0 && (
            <div className="phone-strip-cols" role="group" aria-label={t('studio.status.sections')}>
              {sections.map((s) => (
                <button key={s.index} type="button" className={`player-section${marks && !oldLabels.has(s.label) ? ' is-new' : ''}`} style={{ left: pct(s.startCycle), width: pct(s.cycles) }}
                  aria-label={t('studio.status.playFrom', { name: s.label })}
                  aria-current={at !== null && at >= s.startCycle && at < s.startCycle + s.cycles ? 'true' : undefined}
                  onClick={() => { if (props.soundLocked?.(true)) return; start(s.startCycle); }}><span>{sceneLabel(s.label)?.name ?? s.label}</span></button>
              ))}
            </div>
          )}
          {at !== null && <div className="player-playhead" style={{ ['--at' as string]: at / total }} aria-hidden="true" />}
        </div>
      </section>
    );
    return (
      <>
        {th.strip && createPortal(strip, th.strip)}
        {th.review ?? (
          <section className="play-bar" aria-label={t('studio.app.player')}>
            <div className="play-bar-row">
              {playButton}
              <button type="button" className="play-bar-text" aria-haspopup="dialog" onClick={th.onOpenTrack}>
                <strong>{props.name}</strong>
                {/* the clock reads left to right in every language, as on the seek line */}
                <span>{map && <bdi dir="ltr">{clock((at ?? resting) / cps)} / {clock(map.durationSec)}</bdi>}{map && props.version ? ' · ' : null}{props.version ? t('studio.player.version', { n: props.version }) : !map ? t('studio.track') : null}</span>
              </button>
              {th.more}
            </div>
            {seekInput && <div className="player-seek"><div className="player-seek-track">{seekInput}</div></div>}
          </section>
        )}
      </>
    );
  }

  if (props.list) {
    const names = partNames(lanes.parts);
    return (
      <section className="player player-list" aria-label={t('studio.app.player')}>
        <div className="player-title">
          <h2>{props.name}</h2>
          <p className="player-meta">
            {!tools?.controls.tempo && <span><bdi dir="ltr">{bpm} BPM</bdi></span>}
            {props.version ? <span>{t('studio.player.version', { n: props.version })}</span> : null}
          </p>
        </div>
        <div className="player-seek">
          {playButton}
          <div className="player-seek-track">{seekInput}</div>
          <span className="player-seek-time"><bdi dir="ltr">{clock((at ?? resting) / cps)}{map ? ` / ${clock(map.durationSec)}` : ''}</bdi></span>
        </div>
        {tools && <TrackSteps tools={tools} />}
        {(lanes.parts.length > 0 || tools) && (
          <div className={tools ? 'tap-parts-head' : undefined}>
            <p className="player-ruler-label">{lanes.parts.length > 0 && t('studio.player.partCount', { count: lanes.parts.length })}</p>
            {tools && <TapUndo tools={tools} />}
          </div>
        )}
        <div role="group" aria-label={t('studio.player.parts')} className="player-lanes">
          {lanes.parts.map((p, i) => { const part = tapParts.get(p.id); return (
            <div key={p.id} className={`player-lane${off.has(p.id) ? ' quiet' : ''}${part ? ' tapped' : ''}`}>
              <span className="player-lane-name"><span>{names[i].sound}</span>{names[i].what && <span className="player-lane-what"> — {names[i].what}</span>}</span>
              {muteButtons(p, names[i].full, true)}
              {tools && part && (part.swap || part.level) && <div className="tap-part-row"><PartTools tools={tools} part={part} name={names[i].full} open={picking === p.id} onSound={() => setPicking(p.id)} /></div>}
            </div>
          ); })}
        </div>
        {heardOnly && <p className="player-note">{note}</p>}
        {picker}
      </section>
    );
  }

  const pickedPart = picked !== null ? tapParts.get(picked) : undefined;
  const pickedName = laneNames[lanes.parts.findIndex((p) => p.id === picked)]?.full ?? '';
  return (
    // is-full: known from the code, before the lanes are drawn, so the head keeps its height when they come
    <section className={`player${lanes.parts.length >= 12 ? ' is-full' : ''}`} aria-label={t('studio.app.player')}>
      <div className="player-head">
        <TrackOrb picture={orb} now={at !== null && total > 0 ? at / total : null}>{playButton}</TrackOrb>
        <div className="player-title">
          {props.album && <p className="player-album">{props.album}</p>}
          <h2 title={props.name}>{props.name}</h2>
          <p className="player-meta">
            {!tools?.controls.tempo && <span><bdi dir="ltr">{bpm} BPM</bdi></span>}
            {map && <span className="player-clock"><bdi dir="ltr">{at !== null ? clock(at / cps) : '0:00'} / {clock(map.durationSec)}</bdi></span>}
          </p>
        </div>
        {tools && !waiting && <TrackSteps tools={tools} />}
      </div>

      {!waiting && <>
      {map && total > 0 && (
        <div className="player-seek">
          <span className="player-seek-time">{clock((dragging ?? at ?? 0) / cps)}</span>
          <div className="player-seek-track">
            {seekInput}
            {hover && (
              <span className="player-seek-tip" style={{ ['--x' as string]: hover.x }} aria-hidden="true">
                {clock(hover.cycle / cps)}{sectionAt(hover.cycle) ? ` · ${sectionAt(hover.cycle)!.label}` : ''}
              </span>
            )}
          </div>
          <span className="player-seek-time">{clock(map.durationSec)}</span>
        </div>
      )}

      <div className="player-arrange" style={{ ['--lanes' as string]: lanes.parts.length + (marks?.removed.length ?? 0) }}>
        {sections.length > 0 && (
          <div className="player-row player-ruler">
            <span className="player-row-head player-ruler-label">{t('studio.player.parts')}</span>
            <div className="player-track" role="group" aria-label={t('studio.status.sections')}>
              {sections.map((s) => (
                <button key={s.index} className={`player-section${marks && !oldLabels.has(s.label) ? ' is-new' : ''}`} style={{ left: pct(s.startCycle), width: pct(s.cycles) }}
                  aria-label={t('studio.status.playFrom', { name: s.label })} title={t(marks && !oldLabels.has(s.label) ? 'studio.player.playFromAtNew' : 'studio.player.playFromAt', { name: s.label, time: clock(s.startSec) })}
                  aria-current={at !== null && at >= s.startCycle && at < s.startCycle + s.cycles ? 'true' : undefined}
                  onClick={() => start(s.startCycle)}><SectionName name={sceneLabel(s.label)?.name ?? s.label} /></button>
              ))}
            </div>
          </div>
        )}
        <div role="group" aria-label={t('studio.player.parts')} className="player-lanes">
          {lanes.parts.map((p, i) => {
            const quiet = off.has(p.id);
            const name = laneNames[i].full;
            const mark = marks?.added.has(p.name) ? 'new' : marks?.changed.has(p.name) ? 'changed' : null;
            const isPicked = picked === p.id;
            return (
              // a click on the part (its name or its row) picks it: Mute and Only this show on it, in words
              <div key={p.id} className={`player-row player-lane${quiet ? ' quiet' : ''}${mark ? ` is-${mark}` : ''}${isPicked ? ' picked' : ''}`} style={{ ['--lane' as string]: `var(--track-${(i % 6) + 1})` }}
                onClick={(e) => { if (!(e.target as HTMLElement).closest('button')) setPicked(p.id); }}>
                <div className="player-row-head">
                  <button type="button" className="player-lane-name player-lane-pick" title={name} aria-label={t('studio.player.pick', { name })} aria-pressed={isPicked}
                    onClick={() => setPicked(isPicked ? null : p.id)}>{name}</button>
                  {(isPicked || isMuted(p.id) || solo === p.id) && muteButtons(p, name, true, t('studio.player.onlyThis'))}
                </div>
                <div className="player-track">
                  {mark && <span className="player-badge">{mark === 'new' ? t('studio.player.new') : t('studio.player.changed')}</span>}
                  {sections.length > 0
                    ? sections.map((s, k) => lanes.plays[i]?.[k] && <span key={s.index} className="player-block" style={{ left: pct(s.startCycle), width: pct(s.cycles) }} />)
                    : <span className="player-block player-block-whole" />}
                </div>
              </div>
            );
          })}
          {/* parts the change takes out: a quiet empty lane, so you can see what goes */}
          {marks?.removed.map((p) => (
            <div key={`removed:${p.name}`} className="player-row player-lane is-removed">
              <div className="player-row-head">
                <span className="player-lane-name" title={partName(p).full}>{partName(p).full}</span>
              </div>
              <div className="player-track"><span className="player-badge">{t('studio.player.removed')}</span></div>
            </div>
          ))}
        </div>
        {at !== null && <div className="player-playhead" style={{ ['--at' as string]: at / total }} aria-hidden="true" />}
      </div>
      {lanes.parts.length === 0 && <p className="player-note">{t('studio.player.onePattern')}</p>}
      {tools ? (
        // one line of one height for the picked part's sound and level, or what to do; Undo at its end
        <div className="tap-strip">
          {pickedPart && (pickedPart.swap || pickedPart.level)
            ? <PartTools tools={tools} part={pickedPart} name={pickedName} words open={picking === picked} onSound={() => setPicking(picked)} />
            : <p className="player-note player-pick-hint">{lanes.parts.length > 0 ? t('studio.taps.pickHint') : null}</p>}
          <TapUndo tools={tools} />
          {picker}
        </div>
      ) : lanes.parts.length > 0 && !heardOnly && <p className="player-note player-pick-hint">{t('studio.player.pickHint')}</p>}
      {heardOnly && <p className="player-note">{note}</p>}
      {props.change}
      </>}
    </section>
  );
}
