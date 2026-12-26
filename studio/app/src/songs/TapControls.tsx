// A friend's tap controls on a shared track's page ("Pass the track"): a row for each part with Mute and a sound to
// swap to, and the tempo. No AI: every tap is data (@shawarma/shared taps.ts), and the page plays the track with the
// taps at once.
import { type TapControls as Controls, type Taps } from '@shawarma/shared';
import { rowNames, soundLabel } from './tapWords';
import { t } from '../i18n';

const ChevronIcon = () => <svg className="ic ic-3" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>;

export function TapControls(props: { controls: Controls; taps: Taps; disabled?: boolean; onTaps(next: Taps, what: 'mute' | 'sound' | 'tempo'): void }) {
  const { controls, taps } = props;
  const names = rowNames(controls);
  const off = new Set(taps.muted);
  const bpm = taps.tempo ?? controls.tempo.bpm;
  const { min, max } = controls.tempo;
  const mute = (id: string) => {
    const next = new Set(off);
    if (next.has(id)) next.delete(id); else next.add(id);
    // the last part that plays stays on: a track with every part off is nothing to send
    if (next.size >= controls.parts.length) return;
    props.onTaps({ ...taps, muted: controls.parts.filter((p) => next.has(p.id)).map((p) => p.id) }, 'mute');
  };
  const swap = (id: string, to: string, current: string) => {
    const { [id]: _, ...rest } = taps.sounds;
    props.onTaps({ ...taps, sounds: to === current ? rest : { ...rest, [id]: to } }, 'sound');
  };
  return (
    <section className="pt-rows" aria-label={t('chat.pass.controls')}>
      {controls.parts.map((p, i) => {
        const name = names.get(p.id) ?? p.name;
        const muted = off.has(p.id);
        const to = p.swap ? taps.sounds[p.id] ?? p.swap.current : null;
        const swapped = Boolean(p.swap && to !== p.swap.current);
        const lastOn = !muted && off.size >= controls.parts.length - 1;
        return (
          <div key={p.id} className={`pt-row${muted ? ' off' : ''}`} style={{ ['--lane' as string]: `var(--track-${(i % 6) + 1})` }}>
            <span className="pt-dot" />
            <div className="pt-name">
              <strong>{name}</strong>
              <span className={muted || swapped ? 'chg' : undefined}>
                {muted ? t('chat.pass.off') : swapped ? t('chat.pass.now', { sound: soundLabel(to!).toLocaleLowerCase() }) : t('chat.pass.asSent')}
              </span>
            </div>
            <button type="button" className="btn btn-outline" aria-pressed={muted} aria-label={t('studio.player.mute', { name })} disabled={props.disabled || lastOn}
              onClick={() => mute(p.id)}>{muted ? t('chat.pass.muted') : t('studio.player.muteWord')}</button>
            {p.swap && (
              <span className={`btn btn-outline swap${swapped ? ' changed' : ''}`}>
                <select aria-label={t('chat.pass.soundOf', { name })} value={to!} disabled={props.disabled || muted} onChange={(e) => swap(p.id, e.target.value, p.swap!.current)}>
                  {p.swap.options.map((o) => <option key={o} value={o}>{soundLabel(o)}</option>)}
                </select>
                <span aria-hidden="true">{soundLabel(to!)}</span>
                <ChevronIcon />
              </span>
            )}
          </div>
        );
      })}
      {/* a tempo the code works out for itself cannot be moved here: no slider then */}
      {max > min && <div className="pt-row pt-tempo">
        <div className="pt-name"><strong>{t('chat.pass.tempo')}</strong><b><bdi dir="ltr">{t('chat.pass.bpm', { bpm })}</bdi></b></div>
        <div className="player-seek">
          <span className="player-seek-time">{t('chat.pass.slower')}</span>
          <div className="player-seek-track">
            <input type="range" className="player-seek-input" aria-label={t('chat.pass.tempo')} min={min} max={max} step={1} value={bpm} disabled={props.disabled}
              style={{ ['--seek' as string]: max > min ? (bpm - min) / (max - min) : 0 }}
              onChange={(e) => { const v = Number(e.target.value); props.onTaps({ ...taps, tempo: v === controls.tempo.bpm ? null : v }, 'tempo'); }} />
          </div>
          <span className="player-seek-time">{t('chat.pass.faster')}</span>
        </div>
      </div>}
    </section>
  );
}
