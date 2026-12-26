// The worlds of the themed public pages: the "Made for" pages (made/MadePage.tsx). Each world has a scene drawn
// behind its header and title (CSS and inline SVG, no pictures) and a featured player in its own look: a section
// timeline (most), an editing timeline (video), mixer lanes (stems) or a 16-step drum machine (the drum tool). The
// look is landing/useCase.css (the frame and Halloween) and landing/worlds.css (the rest); the Listen button is
// learn/listen.ts's, so the motion follows its data-playing (and stops under prefers-reduced-motion). Colours are
// classes, never written here.
import type { CSSProperties, ReactNode } from 'react';
import type { WorldTheme } from './made/types';
import { drumGrid, drumName, layerName, songLayers } from './songParts';
import { t } from '../i18n';

/** A part of the song in time, for the timeline under the player. */
export interface PlayerPart { name: string; short: string; bars: number; what?: string }
/** The featured song: its words, its recording, its code (for its layers and drum pattern). */
export interface PlayerSong { name: string; sound: string; src: string | null; code: string; seconds?: number; bpm?: number | null }

const BARS = 40;
/** The bars' shape before the song plays: a still waveform (the same on every render). */
const restHeight = (i: number) => Math.round(30 + 22 * Math.sin(i * 0.7) + 14 * Math.sin(i * 1.9 + 1));
const cssVars = (v: Record<string, string | number>) => v as CSSProperties;

/* ---------------------------------------------------------------- the scenes ---------------------------------- */

/** A bat in flight (its wings flap in CSS). */
function Bat({ n }: { n: 1 | 2 | 3 }) {
  return (
    <span className={`uc-bat uc-bat-${n}`}>
      <svg viewBox="0 0 56 22"><path fill="currentColor" d="M0 8C6 0 14 2 18 8c2-4 5-5 7-2l1-3 1 3h2l1-3 1 3c2-3 5-2 7 2 4-6 12-8 18 0-6-1-9 2-10 6-3-3-7-2-8 1-2-3-5-3-7 1l-3 4-3-4c-2-4-5-4-7-1-1-3-5-4-8-1-1-4-4-7-10-6z" /></svg>
    </span>
  );
}

function Halloween() {
  return <>
    <div className="uc-stars" />
    <div className="uc-glow" />
    <div className="uc-moon" />
    <Bat n={1} /><Bat n={2} /><Bat n={3} />
    <div className="uc-fog" />
  </>;
}

/** A twenty-sided die, drawn face on. */
function D20() {
  return (
    <svg className="tv-d20" viewBox="0 0 100 110">
      <polygon className="tv-d20-body" points="50,2 96,28 96,82 50,108 4,82 4,28" />
      <polygon className="tv-d20-face" points="50,24 80,74 20,74" />
      <path className="tv-d20-edge" d="M50 2 50 24M96 28 80 74M96 82 80 74M50 108 80 74M50 108 20 74M4 82 20 74M4 28 20 74M4 28 50 24M96 28 50 24" />
      <text className="tv-d20-num" x="50" y="64" textAnchor="middle">20</text>
    </svg>
  );
}

function Tavern() {
  return <>
    <div className="tv-planks" />
    <div className="tv-glow" />
    <svg className="tv-sign" viewBox="0 0 240 230">
      <path className="tv-iron" d="M240 18H70v8h170zM96 26l18 0-18 22z" />
      <path className="tv-chain" d="M92 26v40M196 26v40" />
      <rect className="tv-board-edge" x="40" y="64" width="208" height="150" rx="14" />
      <rect className="tv-board" x="48" y="72" width="192" height="134" rx="10" />
      <rect className="tv-board-line" x="58" y="82" width="172" height="114" rx="6" />
      <path className="tv-paint" d="M112 104h50v10h8a14 14 0 0 1 0 28h-8v20a6 6 0 0 1-6 6h-38a6 6 0 0 1-6-6zM162 122v14h8a7 7 0 0 0 0-14z" />
      <path className="tv-foam" d="M108 106c0-10 10-14 16-10 4-8 18-8 22 0 6-4 18 0 16 10z" />
      <path className="tv-paint-2" d="M78 118l4 8 9 1-7 6 2 9-8-5-8 5 2-9-7-6 9-1zM212 118l4 8 9 1-7 6 2 9-8-5-8 5 2-9-7-6 9-1z" />
    </svg>
    <D20 />
    <div className="tv-shelf">
      {[1, 2, 3].map((n) => <span key={n} className={`tv-candle tv-candle-${n}`}><span className="tv-flame" /></span>)}
    </div>
    {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <span key={n} className={`tv-mote tv-mote-${n}`} />)}
  </>;
}

/** A blocky cloud, drawn in whole pixels. */
function PixelCloud({ n }: { n: number }) {
  return (
    <svg className={`px-cloud px-cloud-${n}`} viewBox="0 0 30 12" shapeRendering="crispEdges">
      <path className="px-cloud-shade" d="M2 8h26v3H2z" />
      <path className="px-cloud-body" d="M8 2h6V0h6v2h4v2h4v4h2v3H0V8h2V4h6z" />
    </svg>
  );
}

function Pixel() {
  return <>
    {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <span key={n} className={`px-star px-star-${n}`} />)}
    <PixelCloud n={1} /><PixelCloud n={2} /><PixelCloud n={3} />
    <svg className="px-hills" viewBox="0 0 160 30" preserveAspectRatio="none" shapeRendering="crispEdges">
      <path className="px-hill-far" d="M0 30V18h8v-4h8v-4h10v4h8v4h10v-8h8V6h12v4h8v8h10v-6h10V8h12v6h8v4h10v-8h10v8h8v12z" />
      <path className="px-hill-near" d="M0 30v-6h12v-4h14v4h16v-6h12v6h20v-8h14v8h18v-4h14v4h16v-6h12v12z" />
    </svg>
    {/* our own hero: the shawarma on its spit, out for a run with headphones on; it bumps a block and a note comes out */}
    <svg className="px-block" viewBox="0 0 16 16" shapeRendering="crispEdges">
      <path className="px-block-edge" d="M0 0h16v16H0z" />
      <path className="px-block-face" d="M1 1h14v14H1z" />
      <path className="px-block-mark" d="M5 3h7v2H5zM5 5h1v5H5zM11 5h1v4h-1zM3 10h3v3H3zM9 9h3v3H9z" />
    </svg>
    <svg className="px-note" viewBox="0 0 8 12" shapeRendering="crispEdges">
      <path d="M4 0h1v1h1v1h1v3H6V3H5v7H4v1H1v-1H0V8h1V7h3z" />
    </svg>
    <svg className="px-hero" viewBox="0 0 12 16" shapeRendering="crispEdges">
      <path className="px-hero-spit" d="M5 0h2v2H5zM4 12h1v3H4zM7 12h1v3H7z" />
      <path className="px-hero-meat" d="M1 3h10v4h-1v2H9v2H8v1H4v-1H3V9H2V7H1z" />
      <path className="px-hero-onion" d="M4 2h4v1H4zM3 5h2v2H3zM7 5h2v2H7z" />
      <path className="px-hero-crust" d="M2 4h2v1H2zM7 3h3v1H7zM3 9h5v1H3zM5 11h3v1H5z" />
      <path className="px-hero-ink" d="M4 6h1v1H4zM8 6h1v1H8zM5 8h2v1H5z" />
      <path className="px-hero-phones" d="M0 4h1v3H0zM11 4h1v3h-1zM3 15h2v1H3zM7 15h2v1H7z" />
    </svg>
    <div className="px-ground" />
  </>;
}

function Lofi() {
  return <>
    <div className="lf-lamp" />
    <div className="lf-window">
      <div className="lf-sky" />
      <svg className="lf-city" viewBox="0 0 200 80" preserveAspectRatio="none">
        <path className="lf-city-far" d="M0 80V44h14V30h12v14h10V22h16v22h8V36h14v44zM96 80V26h18v12h10V18h14v26h12V34h16v12h12V30h22v50z" />
        <path className="lf-city-near" d="M0 80V58h22V48h18v10h16V52h20v28zM70 80V56h24V44h16v14h20V50h18v8h22V54h30v26z" />
        {[[18, 52], [30, 36], [44, 28], [108, 32], [128, 26], [160, 40], [182, 36], [80, 62], [140, 60], [26, 64]].map(([x, y]) => <rect key={`${x}-${y}`} className="lf-lit" x={x} y={y} width="3" height="4" />)}
      </svg>
      <div className="lf-rain" />
      <div className="lf-rain lf-rain-2" />
      <div className="lf-drops" />
      <div className="lf-bars" />
    </div>
    <div className="lf-desk" />
    <svg className="lf-plant" viewBox="0 0 60 70">
      <path className="lf-leaf" d="M30 40C18 34 8 20 12 6c10 6 18 18 18 34zM30 40c4-14 14-26 26-28-2 14-12 26-26 28z" />
      <path className="lf-leaf-2" d="M30 42C24 30 24 16 32 4c6 12 4 26-2 38zM30 44c-10-2-22-10-26-20 12 0 22 8 26 20z" />
      <path className="lf-pot" d="M14 44h32l-4 24H18z" />
    </svg>
    <svg className="lf-mug" viewBox="0 0 80 90">
      <path className="lf-steam" d="M28 30c-6-8 6-12 0-20s6-12 0-18" />
      <path className="lf-steam lf-steam-2" d="M42 30c-6-8 6-12 0-20s6-12 0-18" />
      <path className="lf-mug-handle" d="M58 46h6a12 12 0 0 1 0 24h-6v-6h6a6 6 0 0 0 0-12h-6z" />
      <path className="lf-mug-body" d="M12 38h48v34a14 14 0 0 1-14 14H26a14 14 0 0 1-14-14z" />
      <ellipse className="lf-coffee" cx="36" cy="38" rx="24" ry="4" />
    </svg>
    <div className="lf-grain" />
  </>;
}

function Editor() {
  return <>
    <div className="ed-grid" />
    <div className="ed-glow" />
    <div className="ed-monitor">
      <div className="ed-monitor-bar"><span /><span /><span /><b>{t('site.world.program')}</b><i>00:00:12:04</i></div>
      <div className="ed-shot">
        <div className="ed-sun" />
        <svg className="ed-hills" viewBox="0 0 160 60" preserveAspectRatio="none">
          <path className="ed-hill-far" d="M0 60V34c20-12 40-14 60-4s38 4 54-6 32-10 46-2v38z" />
          <path className="ed-hill-near" d="M0 60V46c24-10 48-8 70 0s50 6 90-8v22z" />
        </svg>
        <div className="ed-safe" />
        <div className="ed-lower"><b /><i /></div>
      </div>
      <div className="ed-transport"><span className="ed-t-back" /><span className="ed-t-play" /><span className="ed-t-fwd" /></div>
    </div>
  </>;
}

const LANE_COLOURS = ['drums', 'bass', 'chords', 'melody'] as const;
const laneColour = (name: string, i: number) => (LANE_COLOURS as readonly string[]).includes(name) ? name : LANE_COLOURS[i % 4];

function Mixer() {
  return <>
    <div className="mx-glow" />
    <div className="mx-console">
      {LANE_COLOURS.map((c, i) => (
        <div key={c} className={`mx-strip mx-c-${c}`} style={cssVars({ '--i': i })}>
          <span className="mx-knob" /><span className="mx-knob mx-knob-2" />
          <span className="mx-chip">{layerName(c)}</span>
          <span className="mx-meter"><span /></span>
          <span className="mx-fader"><span /></span>
        </div>
      ))}
    </div>
  </>;
}

function DrumMachine() {
  return <>
    <div className="dm-stripe" />
    <div className="dm-brush" />
    <div className="dm-big" />
  </>;
}

function Brand() {
  return <>
    <div className="br-glow br-glow-1" />
    <div className="br-glow br-glow-2" />
    <div className="br-grain" />
  </>;
}

/* SEO part 2: seven more worlds */

/** Synthwave: a striped neon sun over a moving grid and dark mountains. */
function Synthwave() {
  return <>
    {[1, 2, 3, 4, 5, 6].map((n) => <span key={n} className={`sw-star sw-star-${n}`} />)}
    <div className="sw-sun" />
    <svg className="sw-hills" viewBox="0 0 200 40" preserveAspectRatio="none">
      <path className="sw-hill-far" d="M0 40V26l18-12 14 8 20-16 22 14 16-6 24 16 20-14 18 10 22-18 26 20v12z" />
      <path className="sw-hill-near" d="M0 40V32l24-8 18 6 26-10 20 8 30-6 22 8 26-12 34 10v12z" />
    </svg>
    <div className="sw-floor"><div className="sw-grid" /></div>
  </>;
}

/** Cinematic: spotlights over a dark stage, a strip of film and fine grain. */
function Cinema() {
  return <>
    <div className="cn-beam cn-beam-1" />
    <div className="cn-beam cn-beam-2" />
    <div className="cn-strip"><div className="cn-frames" /></div>
    <div className="cn-grain" />
    <div className="cn-bars" />
  </>;
}

/** The chord tool: a staff of music and a long piano keyboard. */
function Keys() {
  return <>
    <div className="ky-glow" />
    {/* the lines stretch to the width; the notes keep their shape (they sit on the same 80-high grid) */}
    <div className="ky-staff">
      <svg className="ky-staff-lines" viewBox="0 0 240 80" preserveAspectRatio="none">
        <path className="ky-lines" d="M0 20h240M0 30h240M0 40h240M0 50h240M0 60h240" />
      </svg>
      <svg className="ky-staff-notes" viewBox="0 0 240 80">
        <ellipse className="ky-note" cx="60" cy="50" rx="6" ry="4.5" /><path className="ky-stem" d="M65.5 50V22" />
        <ellipse className="ky-note" cx="60" cy="40" rx="6" ry="4.5" /><ellipse className="ky-note" cx="60" cy="30" rx="6" ry="4.5" />
        <ellipse className="ky-note" cx="130" cy="45" rx="6" ry="4.5" /><ellipse className="ky-note" cx="130" cy="35" rx="6" ry="4.5" /><path className="ky-stem" d="M135.5 45V14" />
        <ellipse className="ky-note" cx="200" cy="55" rx="6" ry="4.5" /><ellipse className="ky-note" cx="200" cy="45" rx="6" ry="4.5" /><path className="ky-stem" d="M205.5 55V26" />
      </svg>
    </div>
    <div className="ky-keys" />
  </>;
}

/** The loop tool: rings with a playhead going round, like a looper. */
function Looper() {
  return <>
    <div className="lp-glow" />
    <div className="lp-rings">
      <span className="lp-ring lp-ring-1" /><span className="lp-ring lp-ring-2" /><span className="lp-ring lp-ring-3" />
      <span className="lp-sweep" />
      {[0, 1, 2, 3, 4, 5, 6, 7].map((n) => <span key={n} className="lp-dot" style={cssVars({ '--n': n })} />)}
    </div>
  </>;
}

/** The agent world (/developers): a dot grid at night, a lime and a violet glow, and the calls an agent makes,
 *  drifting up faintly on the right. */
const AGENT_CALLS = ['make_song({ description })', 'change_song({ request })', 'export_audio({ format: "mp3" })', 'POST /v1/songs', 'restore_version({ version_id })', 'share_song()'];
function Agent() {
  return <>
    <div className="ag-grid" />
    <div className="ag-glow ag-glow-1" />
    <div className="ag-glow ag-glow-2" />
    <div className="ag-calls">
      {AGENT_CALLS.map((c, i) => <span key={c} className="ag-call" style={cssVars({ '--i': i })}><b>›</b> {c}</span>)}
    </div>
  </>;
}

/* ---- the GEO answer pages ---- */

/** Make music with Claude: a warm chat on paper; the tool calls are quiet lines between the messages. */
function Clay() {
  return <>
    <div className="cl-glow" />
    <div className="cl-chat">
      <p className="cl-you" style={cssVars({ '--i': 0 })}>{t('site.world.clay.ask')}</p>
      <p className="cl-tool" style={cssVars({ '--i': 1 })}><b>↳</b> {t('site.world.clay.tool1')}</p>
      <div className="cl-song" style={cssVars({ '--i': 2 })}>
        <span className="cl-song-play" />
        <span className="cl-song-wave">{Array.from({ length: 22 }, (_, i) => <i key={i} style={cssVars({ '--h': `${restHeight(i * 2 + 5)}%` })} />)}</span>
        <b>0:32</b>
      </div>
      <div className="cl-reply" style={cssVars({ '--i': 3 })}><i /><i /><i /></div>
      <p className="cl-you" style={cssVars({ '--i': 4 })}>{t('site.world.clay.again')}</p>
      <p className="cl-tool" style={cssVars({ '--i': 5 })}><b>↳</b> {t('site.world.clay.tool2')}</p>
    </div>
  </>;
}

/** Music MCP server: a patch bay, five agents patched into one server, a signal running down each cable. */
const BAY = ['Claude Code', 'Codex', 'Cursor', 'Claude.ai', 'ChatGPT'];
const bayY = (i: number) => 12 + i * 19;
const SCENES: Record<WorldTheme, () => ReactNode> = {
  halloween: Halloween, tavern: Tavern, pixel: Pixel, lofi: Lofi, editor: Editor, mixer: Mixer, 'drum-machine': DrumMachine, brand: Brand,
  synthwave: Synthwave, cinema: Cinema, keys: Keys, looper: Looper, agent: Agent, clay: Clay,
};

/** The world drawn behind the header and title (from the top of the page, so nothing is cut off). */
export function Scene({ theme }: { theme: WorldTheme }) {
  const Draw = SCENES[theme];
  return <div className={`uc-sky uc-sky-${theme}`} aria-hidden="true"><Draw /></div>;
}

/* ---------------------------------------------------------------- the players --------------------------------- */

function PlayButton({ song, small }: { song: { name: string; src: string | null }; small?: boolean }) {
  if (!song.src) return null;
  return <button type="button" className={small ? 'uc-play uc-play-sm' : 'uc-play'} data-listen={song.src} data-name={song.name} aria-label={t('site.home.listen', { name: song.name })} />;
}

/** The still waveform that dances while the song plays. */
function Bars() {
  return (
    <div className="uc-bars" aria-hidden="true">
      {Array.from({ length: BARS }, (_, i) => <span key={i} style={cssVars({ '--i': i, '--h': `${restHeight(i)}%` })} />)}
    </div>
  );
}

function Parts({ parts }: { parts: PlayerPart[] }) {
  return (
    <ol className="uc-parts" aria-label={t('site.world.parts')} style={{ gridTemplateColumns: parts.map((p) => `minmax(min-content, ${p.bars}fr)`).join(' ') }}>
      {parts.map((p) => <li key={p.name} title={p.what}><b>{p.name}</b>{p.short}</li>)}
    </ol>
  );
}

const clock = (s: number) => `0:${String(Math.round(s)).padStart(2, '0')}`;

/** The video page: the song as a music clip on an editor's timeline, under the video's clips and a voice-over; the
 *  playhead crosses it while the recording plays (as long as the recording). */
function Timeline({ song, parts }: { song: PlayerSong; parts: PlayerPart[] }) {
  const seconds = song.seconds ?? 20;
  const total = parts.reduce((n, p) => n + p.bars, 0);
  return (
    <div className="ed-timeline" style={cssVars({ '--clip-dur': `${seconds}s` })}>
      <div className="ed-ruler" aria-hidden="true">
        {[0, 0.25, 0.5, 0.75].map((f) => <span key={f} style={cssVars({ '--x': `${f * 100}%` })}>{clock(f * seconds)}</span>)}
      </div>
      <div className="ed-track ed-track-v" aria-hidden="true">
        <b>{t('site.world.trackV1')}</b>
        <div>{parts.map((p, i) => <span key={p.name} className={`ed-clip ed-clip-${(i % 3) + 1}`} style={cssVars({ '--w': p.bars / total })}>{p.name}</span>)}</div>
      </div>
      <div className="ed-track ed-track-a" aria-hidden="true">
        <b>{t('site.world.trackA1')}</b>
        <div><span className="ed-clip ed-clip-music"><em>{song.name}</em><Bars /></span></div>
      </div>
      <div className="ed-track ed-track-vo" aria-hidden="true">
        <b>{t('site.world.trackA2')}</b>
        <div><span className="ed-clip ed-clip-vo" style={cssVars({ '--l': '8%', '--w': 0.3 })}>{t('site.world.voice')}</span><span className="ed-clip ed-clip-vo" style={cssVars({ '--l': '52%', '--w': 0.34 })}>{t('site.world.voice')}</span></div>
      </div>
      <span className="ed-playhead" aria-hidden="true" />
      <Parts parts={parts} />
    </div>
  );
}

/** The stems page: one lane per layer of the song, each with its own colour and level meter. */
function Lanes({ song }: { song: PlayerSong }) {
  const layers = songLayers(song.code);
  return (
    <ul className="mx-lanes" aria-label={t('site.world.layers')}>
      {layers.map((name, i) => (
        <li key={name} className={`mx-lane mx-c-${laneColour(name, i)}`} style={cssVars({ '--i': i })}>
          <b>{layerName(name)}</b>
          <span className="mx-blocks" aria-hidden="true">
            {Array.from({ length: 16 }, (_, k) => <span key={k} style={cssVars({ '--k': k, '--h': `${40 + ((k * 7 + i * 13) % 5) * 14}%` })} />)}
          </span>
          <span className="mx-meter mx-meter-lane" aria-hidden="true"><span /></span>
        </li>
      ))}
    </ul>
  );
}

const PAD_GROUPS = ['red', 'orange', 'yellow', 'white'] as const;

/** The drum tool: the song's pattern on a drum machine of 16 steps (8 for a rhythm counted in eight). The pads light in time while it plays (the tempo
 *  sets one step's length); the big round button is the Listen button. */
function Machine({ song, children }: { song: PlayerSong; children?: ReactNode }) {
  const rows = drumGrid(song.code);
  const steps = rows[0]?.steps.length ?? 16;
  const bpm = song.bpm ?? 90;
  const step = 60 / bpm / (steps / 4);
  return (
    <div className="dm-machine" style={cssVars({ '--dm-step': `${step.toFixed(4)}s`, '--dm-bar': `${(step * steps).toFixed(4)}s`, '--dm-steps': steps })}>
      <div className="dm-top">
        <div className="dm-plate"><b>{t('site.world.machine')}</b><span>{t('site.world.composer')}</span></div>
        <div className="dm-lcd" aria-live="off">
          <span className="dm-lcd-label">{t('site.world.pattern')}</span>
          <span className="dm-lcd-name">{song.name}</span>
          <span className="dm-lcd-sound">{/BPM/.test(song.sound) ? song.sound : `${bpm} BPM · ${song.sound}`}</span>
        </div>
        <div className="dm-knobs" aria-hidden="true">
          {[t('site.world.tempo'), t('site.world.swing'), t('site.world.level')].map((k, i) => <span key={k} className="dm-knob" style={cssVars({ '--i': i })}><i />{k}</span>)}
        </div>
        <div className="dm-start">
          <PlayButton song={song} />
          <span aria-hidden="true">{t('site.world.startStop')}</span>
        </div>
      </div>
      <div className="dm-grid" role="img" aria-label={t('site.world.patternLabel', { rows: rows.map((r) => t('site.world.patternRow', { name: drumName(r.sound).toLowerCase(), steps: r.steps.flatMap((x, i) => (x ? [i + 1] : [])).join(', ') })).join('; ') })}>
        {rows.map((r) => (
          <div key={r.sound} className="dm-row">
            <b>{drumName(r.sound)}</b>
            {r.steps.map((on, i) => <span key={i} className={`dm-pad dm-pad-${PAD_GROUPS[Math.floor(i / (steps / 4))]}${on ? ' dm-on' : ''}`} style={cssVars({ '--s': i })} />)}
          </div>
        ))}
        <div className="dm-row dm-leds" aria-hidden="true">
          <b>{t('site.world.step')}</b>
          {Array.from({ length: steps }, (_, i) => <span key={i} style={cssVars({ '--s': i })}><i />{i + 1}</span>)}
        </div>
      </div>
      {children}
    </div>
  );
}

/** The one big player at the top of a world's page: play, the song's name and sound, the world's picture of the
 *  song, then the page's own actions (`children`). */
export function FeaturedPlayer({ theme, song, parts, children }: { theme: WorldTheme; song: PlayerSong; parts: PlayerPart[]; children?: ReactNode }) {
  if (theme === 'drum-machine') return <div className="uc-player dm-player"><Machine song={song}>{children}</Machine></div>;
  return (
    <div className={`uc-player uc-player-${theme}`}>
      <div className="uc-player-top">
        <PlayButton song={song} />
        <div>
          <p className="uc-song-name">{song.name}</p>
          <p className="uc-song-sound">{song.sound}</p>
        </div>
        {song.bpm ? <span className="uc-bpm" aria-hidden="true">{song.bpm} BPM</span> : null}
      </div>
      {theme === 'editor' ? <Timeline song={song} parts={parts} />
        : theme === 'mixer' ? <Lanes song={song} />
        : <><Bars /><Parts parts={parts} /></>}
      {children}
    </div>
  );
}

/** A smaller player card for a page's other songs. */
export function SongCard({ song, emoji, ask, open, step }: { song: { name: string; sound: string; src: string | null }; emoji: string; ask?: string; open: string | null; step?: number }) {
  if (!song.src) return null;
  return (
    <li className="uc-song">
      {step ? <span className="uc-song-step" aria-hidden="true">{step}</span> : null}
      {ask && step ? <p className="uc-song-ask"><span>{t('site.world.youAsked')}</span>{t('common.quoted', { text: ask })}</p> : null}
      <div className="uc-song-card">
        <div className="uc-song-head">
          <PlayButton song={song} small />
          <span className="uc-song-emoji" aria-hidden="true">{emoji}</span>
        </div>
        <p className="uc-song-title">{song.name}</p>
        <p className="uc-song-desc">{song.sound}</p>
        {ask && !step ? <p className="uc-song-asked"><span>{t('site.world.youAsked')}</span>{t('common.quoted', { text: ask })}</p> : null}
        <div className="uc-song-wave" aria-hidden="true">
          {Array.from({ length: 24 }, (_, i) => <span key={i} style={cssVars({ '--i': i, '--h': `${restHeight(i * 2 + 3)}%` })} />)}
        </div>
        {open && <a className="uc-song-open" href={open}>{t('site.world.makeYours')}</a>}
      </div>
    </li>
  );
}
