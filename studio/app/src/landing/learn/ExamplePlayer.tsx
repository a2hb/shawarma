// The player of an example on /learn/examples: Play, the track's name, its waveform and its length, in the look of the
// player other sites embed (server shares/embed.ts). It plays the example's recording through the page's one Listen
// player (listen.ts), which also moves the played part of the waveform (playingNotes.ts, --p). The waveform's heights
// are drawn once (scripts/learn-peaks.mjs) as an SVG path, so nothing loads before Play.
import { t } from '../../i18n';
import { PlayIcon } from './Code';
import { CLIP_FILES, clipNotesSrc, clipSrc } from './audio';
import peaks from './peaks.json';

const PEAKS = peaks as Record<string, number[]>;
export const peaksOf = (clip: string): number[] | null => PEAKS[CLIP_FILES[clip]?.hash ?? ''] ?? null;

/** Bars around the middle line: 4 units a bar, 2.4 of it drawn, never thinner than 8 of 100. */
export const wavePath = (heights: number[]): string => heights
  .map((v, i) => { const h = Math.max(8, Math.round(v * 100)); return `M${i * 4} ${(100 - h) / 2}h2.4v${h}h-2.4z`; }).join('');

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

export function ExamplePlayer({ clip, name }: { clip: string; name: string }) {
  const src = clipSrc(clip);
  const heights = peaksOf(clip);
  if (!src || !heights) return null;
  const wave = <svg viewBox={`0 0 ${heights.length * 4} 100`} preserveAspectRatio="none"><path d={wavePath(heights)} /></svg>;
  return (
    <div className="ld-explay">
      <button type="button" className="ld-listen ld-explay-play" data-listen={src} data-name={name} data-play-word="play" data-notes={clipNotesSrc(clip) ?? undefined} aria-label={t('site.home.playName', { name })}><PlayIcon /></button>
      <div className="ld-explay-wave" aria-hidden="true">
        {wave}
        <span className="ld-explay-on" data-code-progress hidden>{wave}</span>
      </div>
      <span className="ld-explay-time" aria-hidden="true">{clock(CLIP_FILES[clip].seconds)}</span>
    </div>
  );
}
