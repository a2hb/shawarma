// /table/r/<id>: what a player opens. One button, then the table's sound at the same bar as everyone's, with their own
// volume. Scene names are not shown here: they would tell the story. With the helper's key in the address (after #) the
// same page has the scenes and effects to tap; the host's browser does what is tapped.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { STRENGTHS } from '@shawarma/shared';
import { Mark } from '../../brand/Mark';
import { dir, href, t, type MessageKey } from '../../i18n';
import { getRuntime, setSoundPacks } from '../../runtime/client';
import { precheckShared } from '../../songs/api';
import { tableChecks } from '../checks';
import type { SceneView } from '../doc';
import { Glyph } from '../Glyph';
import { knownScene, primeButton, useTable, warmEffects } from '../store';
import { EFFECTS } from '../sounds/effects';
import { keepSession } from '../session';
import { getRoom, listenRoom, RoomError, sendTap, type RoomState, type RoomTap } from './api';
import { createFollower } from './player';
import '../table.css';
import './join.css';

const ROOM = /^\/table\/r\/([a-z0-9]{10})$/;
export const roomIdOf = (path: string) => ROOM.exec(path)?.[1] ?? null;
type Load = { kind: 'loading' } | { kind: 'ok' } | { kind: 'gone' } | { kind: 'full' } | { kind: 'error' };

export function JoinPage({ id }: { id: string }) {
  const [key] = useState(() => (/^#([\w-]{16,40})$/.exec(window.location.hash)?.[1]));
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [state, setState] = useState<RoomState | null>(null);
  const [board, setBoard] = useState<SceneView[]>([]);
  const [online, setOnline] = useState(true);
  const [joined, setJoined] = useState(false);
  const [quiet, setQuiet] = useState(false);
  const [volume, setVolume] = useState(0.8);
  const [note, setNote] = useState('');
  const follower = useRef<ReturnType<typeof createFollower> | null>(null);
  const b = useTable();

  useEffect(() => {
    document.title = t('table.join.pageTitle');
    let stop: (() => void) | null = null, away = false;
    getRoom(id).then((r) => {
      if (away) return;
      setSoundPacks('hosted', r.packsUrl ?? null);
      getRuntime().setPrecheck(tableChecks(r.share ? precheckShared(r.share) : null));
      const f = follower.current = createFollower(r.share);
      setLoad({ kind: 'ok' });
      const off = listenRoom(id, key, (e) => {
        if (e.event === 'state') { setState(e.data); f.state(e.data); }
        else if (e.event === 'moment') f.moment(e.data);
        else if (e.event === 'board') void f.know(e.data).then(() => setBoard(e.data.flatMap((x) => { const s = knownScene(x); return s ? [s] : []; })));
        else if (e.event === 'load') f.load(e.data);
        else if (e.event === 'closed') { f.stop(); setLoad({ kind: 'gone' }); }
        else if (e.event === 'full') setLoad({ kind: 'full' });
      }, setOnline);
      stop = () => { off(); f.stop(); };
      setTimeout(warmEffects, 1500);
    }).catch((e: unknown) => { if (!away) setLoad({ kind: e instanceof RoomError && e.status === 404 ? 'gone' : 'error' }); });
    return () => { away = true; stop?.(); };
  }, [id, key]);
  useEffect(() => (joined ? keepSession({ stop: () => setQuiet(true) }) : undefined), [joined]);
  useEffect(() => { follower.current?.volume(quiet ? 0 : volume); }, [volume, quiet, joined]);

  const join = () => { setJoined(true); void follower.current?.join(); };
  const tap = (x: RoomTap) => { setNote(''); sendTap(id, key!, x).then((r) => { if (!r.heard) setNote(t('table.join.hostAway')); }, () => setNote(t('table.join.failed'))); };
  const home = <a className="tb-home" href={href('/table')} aria-label={t('table.name')}><Mark size={30} /></a>;
  if (load.kind !== 'ok') return <main className="tb-alone"><div className="tb-gone">{home}{load.kind === 'loading' ? <p role="status">{t('common.loading')}</p> : <><h1>{t(load.kind === 'full' ? 'table.join.full' : load.kind === 'gone' ? 'table.join.gone' : 'table.join.failed')}</h1><p>{t(load.kind === 'full' ? 'table.join.fullWhy' : load.kind === 'gone' ? 'table.join.goneWhy' : 'table.join.failedWhy')}</p></>}</div></main>;
  const plays = Boolean(state?.scene) || Object.values(state?.amb ?? {}).some((x) => (x ?? 0) > 0);
  const step = state?.scene ? state.strengths.at(-1)?.strength ?? 2 : 0;
  const says = !online ? t('table.join.away') : !joined ? t(key ? 'table.join.helperWhy' : 'table.join.why') : b.needsTap ? t('table.needsTap') : b.error ?? (b.starting && !b.scene ? t('table.loading') : quiet ? t('table.join.muted') : plays ? t('table.join.playing') : t('table.join.waiting'));
  return (
    <main className={`tb-alone tbj${key ? ' helper' : ''}`} data-heat={step} data-joined={joined || undefined} data-playing={b.scene !== null || undefined}>
      <header>{home}<strong>{key ? t('table.join.helper') : t('table.name')}</strong></header>
      <div className="tbj-hear">
        {!key && <div className="tbj-lamp" aria-hidden="true"><Glyph id="dice" /></div>}
        <h1>{key ? t('table.join.helperTitle') : !joined ? t('table.join.title') : t('table.join.in')}</h1>
        <p role="status">{says}</p>
        <div className="tbj-tap" ref={primeButton}>
          {!joined || b.needsTap ? <button type="button" className="tb-go" onClick={join}>{t(key ? 'table.join.hear' : 'table.join.go')}</button>
            : <button type="button" className="tb-go tb-soft" aria-pressed={quiet} onClick={() => setQuiet(!quiet)}>{quiet ? t('table.join.unmute') : t('table.join.mute')}</button>}
        </div>
        {joined && <label className="tb-fader"><span>{t('table.join.volume')}</span><input type="range" min={0} max={100} value={Math.round(volume * 100)} dir={dir()} style={{ '--tb-fill': `${Math.round(volume * 100)}%` } as CSSProperties} onChange={(e) => { setQuiet(false); setVolume(Number(e.currentTarget.value) / 100); }} /></label>}
      </div>
      {key && <div className="tb tbj-board">
        {note && <p role="alert" className="tb-err">{note}</p>}
        <div className="tb-scenes" role="group" aria-label={t('table.scenes')}>
          {board.map((s, i) => <button key={s.id} type="button" className={`tb-scene${state?.scene === s.id ? ' on' : ''}`} data-scene={s.id} aria-pressed={state?.scene === s.id} style={{ '--tb-light': `var(--tb-light-${(i % 6) + 1})` } as CSSProperties} onClick={() => tap({ do: 'scene', id: s.id })}><Glyph id={s.emblem} /><span className="tb-scene-words"><strong>{s.name}</strong></span></button>)}
        </div>
        <div className="tb-heat" role="group" aria-label={t('table.strength')}>{STRENGTHS.map((x) => <button key={x} type="button" className={`tb-heat-${x}`} aria-pressed={step === x} disabled={!state?.scene} onClick={() => tap({ do: 'strength', strength: x })}><i aria-hidden="true">{Array.from({ length: x }, (_, k) => <b key={k} />)}</i>{t(`table.strength.${x}` as MessageKey)}</button>)}</div>
        <div className="tb-row"><button type="button" className="tb-go tb-soft" onClick={() => tap({ do: 'off' })}>{t('table.off')}</button><button type="button" className="tb-end win" disabled={!state?.scene} onClick={() => tap({ do: 'ending', which: 'win' })}>{t('table.win')}</button><button type="button" className="tb-end lose" disabled={!state?.scene} onClick={() => tap({ do: 'ending', which: 'lose' })}>{t('table.lose')}</button></div>
        <div className="tb-tiles">{EFFECTS.map((f) => <button key={f} type="button" className="tb-tile" data-fx={f} onClick={() => tap({ do: 'effect', id: f })}><Glyph id={f} /><span>{t(`table.fx.${f}` as MessageKey)}</span></button>)}</div>
      </div>}
    </main>
  );
}
