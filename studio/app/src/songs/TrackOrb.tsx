// A track's own picture: the home page's orb, drawn from this track's parts. One ring for each part, a break in it
// where the part rests, the beating middle where Play stands. Read from the code alone (songs/parts.ts), so it is
// there before the track ever played. The same track is always the same orb: in the player, on its shared page, on
// the daily track and on the cards of "What you can make".
import type { ReactNode } from 'react';
import type { TrackPicture } from './parts';
import './trackOrb.css';

/** Rings drawn at most (a track with more parts shows its first ones: thinner rings than these are only noise). */
const RINGS = 6;
/** The rings' room, of a 200 x 200 drawing: from the middle's edge to the orb's. */
const INNER = 44, OUTER = 94;
/** In how many dashes each ring is cut, from the middle out: the slow parts long, the outer ones quick. */
const DASHES = [4, 8, 16, 12, 24, 32];
/** Air between two dashes, in turns at the outer edge. */
const AIR = 0.012;

const at = (r: number, turn: number) => { const a = (turn - 0.25) * 2 * Math.PI; return `${(100 + r * Math.cos(a)).toFixed(1)} ${(100 + r * Math.sin(a)).toFixed(1)}`; };

/** Each ring: its radius, the width of its line, and one path for its dashes. */
export function orbRings(picture: Pick<TrackPicture, 'lanes' | 'sections' | 'total'>): { r: number; width: number; d: string }[] {
  // a track whose parts cannot be told apart is one part
  const lanes = picture.lanes.length ? picture.lanes.slice(0, RINGS) : [{ plays: [true] }];
  const room = (OUTER - INNER) / lanes.length;
  const width = Math.min(8, room * 0.52);
  return lanes.map((lane, i) => {
    const r = Math.round((INNER + room * (i + 0.5)) * 10) / 10;
    const n = DASHES[i % DASHES.length];
    // a round end reaches half the line's width past the dash
    const pad = AIR * (OUTER / r) + width / 2 / (2 * Math.PI * r);
    const plays = (turn: number) => {
      const s = picture.sections.findIndex((x) => turn * picture.total >= x.start && turn * picture.total < x.start + x.cycles);
      return s < 0 ? lane.plays[0] !== false : Boolean(lane.plays[s]);
    };
    const d = Array.from({ length: n }, (_, k) => k).filter((k) => plays((k + 0.5) / n))
      .map((k) => { const a = k / n + pad, b = Math.max(a + 0.002, (k + 1) / n - pad); return `M${at(r, a)}A${r} ${r} 0 ${b - a > 0.5 ? 1 : 0} 1 ${at(r, b)}`; }).join('');
    return { r, width: Math.round(width * 10) / 10, d };
  });
}

/** `now`: how far through the track the sound is (0 to 1), null while it is still. `children`: the Play button. */
export function TrackOrb({ picture, now = null, className, children }: { picture: TrackPicture; now?: number | null; className?: string; children?: ReactNode }) {
  return (
    <span className={`t-orb${now !== null ? ' is-on' : ''}${className ? ` ${className}` : ''}`}>
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <circle className="t-orb-rest" cx="100" cy="100" r="99" />
        {orbRings(picture).map((g, i) => (
          <g key={i} style={{ ['--ring' as string]: `var(--track-${(i % 6) + 1})` }} strokeWidth={g.width}>
            <circle className="t-orb-lane" cx="100" cy="100" r={g.r} /><path className="t-orb-ring" d={g.d} />
          </g>
        ))}
        {now !== null && <line className="t-orb-hand" x1="100" y1="58" x2="100" y2="4" transform={`rotate(${(now * 360).toFixed(1)} 100 100)`} />}
        {!children && <circle className="t-orb-core" cx="100" cy="100" r="32" />}
      </svg>
      {children}
    </span>
  );
}
