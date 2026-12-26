// The home page under its first view (Landing.tsx): three jobs with their sounds, the code with its rings, and the ready
// tracks. The sounds: learn/listen.ts (recordings), orbPlay.ts (the game's short sounds), codeSwap.ts (the three versions).
import type { ReactNode } from 'react';
import { RIGHTS_MAKING } from '@shawarma/shared';
import { MCP_URL } from '../developer/setup';
import { href, lang, t, type MessageKey } from '../i18n';
import { rich } from '../i18n/rich';
import { SOMEONE_OPEN } from '../someone/someone';
import { CODE_LINES, CODE_PARTS, SWAPS, pieceText, type CodePart } from './homeCode';
import { claudeSteps, clock, readyTracks, type ReadyTrack } from './homeScrollLogic';
import { CLIP_FILES, clipSrc } from './learn/audio';
import { ringsSvg } from './orbLogic';

const Tri = () => <span className="hm-play-tri" aria-hidden="true" />;

/** A recording as a pill: its name with Play (learn/listen.ts). */
function Clip({ clip, word }: { clip: string; word: MessageKey }) {
  const src = clipSrc(clip);
  return src && (
    <button type="button" className="ld-pill ld-pill-line hm-sound" data-listen={src} data-name={t(word)} data-song-tile={`door-${clip}`} data-playing="false" aria-label={t('site.home.listen', { name: t(word) })}><Tri />{t(word)}</button>
  );
}

const STINGS = ['win', 'lose', 'pickup', 'levelup'] as const;
/** What a plan covers in this job, in the rule's own words (shared rights.ts). */
function Covered({ job }: { job: 'game' | 'video' }) {
  const uses: readonly { tier: string; en: string; ar: string }[] = RIGHTS_MAKING[job];
  return (
    <dl className="hm-covered">
      {(['free', 'pro'] as const).map((tier) => <div key={tier}><dt>{t(tier === 'free' ? 'site.home.planFree' : 'site.home.planPro')}</dt><dd>{uses.find((u) => u.tier === tier)![lang()]}</dd></div>)}
    </dl>
  );
}

function Door({ title, text, sounds, covered, to, go, card }: { title: string; text: string; sounds: ReactNode; covered: ReactNode; to: string; go: string; card: string }) {
  return (
    <article className="hm-door">
      <h3>{title}</h3>
      <p>{text}</p>
      <div className="hm-sounds" role="group" aria-label={t('site.home.doorSounds')}>{sounds}</div>
      {covered}
      <a className={card === 'table' ? 'ld-pill hm-open' : 'hm-link'} href={href(to)} data-start-card={card}>{go}</a>
    </article>
  );
}

/** Three jobs: games, game nights, videos. */
export function Doors() {
  return (
    <section className="hm-sec" aria-labelledby="hm-doors">
      <h2 id="hm-doors" className="hm-h">{t('site.home.doors')}</h2>
      <div className="hm-doors">
        <Door title={t('site.home.game')} text={t('site.home.gameText')} to="/make/game-music" go={t('site.home.gameGo')} card="games" covered={<Covered job="game" />}
          sounds={STINGS.map((s) => <button key={s} type="button" className="ld-pill ld-pill-line hm-sound" data-sting={s} data-song-tile={`sting-${s}`}>{t(`site.home.sting.${s}`)}</button>)} />
        <Door title={t('site.home.night')} text={t('site.home.nightText')} to="/table" go={t('site.home.nightGo')} card="table" covered={<p className="hm-covered">{t('site.home.nightMore')}</p>}
          sounds={<><Clip clip="made-dnd-tavern" word="site.home.clip.tavern" /><Clip clip="made-dnd-forest" word="site.home.clip.forest" /><Clip clip="made-dnd-dungeon" word="site.home.clip.dungeon" /></>} />
        <Door title={t('site.home.video')} text={t('site.home.videoText')} to="/make/video-background-music" go={t('site.home.videoGo')} card="videos" covered={<Covered job="video" />}
          sounds={<><Clip clip="made-tiktok-hook" word="site.home.clip.hook" /><Clip clip="made-video-vlog" word="site.home.clip.vlog" /><Clip clip="made-youtube-tutorial" word="site.home.clip.tutorial" /></>} />
      </div>
    </section>
  );
}

const PART_WORD: Record<CodePart, MessageKey> = { drums: 'site.orb.part.drums', bass: 'site.orb.part.bass', keys: 'site.orb.part.chords', melody: 'site.orb.part.melody' };

/** The code: one line for each part, tied to its ring (hover, tap or a part's name), and one track asked for two changes. */
export function CodeSection() {
  return (
    <section className="hm-sec hm-code" aria-labelledby="hm-how" data-code="">
      <div className="hm-code-say">
        <h2 id="hm-how" className="hm-h">{t('site.home.code')}</h2>
        <p className="hm-sub">{t('site.home.codeText')}</p>
      </div>
      <div className="hm-code-rings">
        <svg viewBox="0 0 1000 1000" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ringsSvg(CODE_PARTS, true, true) }} />
        <div className="hm-code-parts" role="group" aria-label={t('site.home.codeParts')}>
          {CODE_LINES.map((l) => <button key={l.part} type="button" className="ld-pill ld-pill-line" data-code-part={l.part} aria-pressed="false">{t(PART_WORD[l.part])}</button>)}
        </div>
      </div>
      <ol className="hm-lines" dir="ltr" lang="en">
        {CODE_LINES.map((l) => (
          <li key={l.part} data-line={l.part}>
            <code>{l.pieces.map((p, i) => (p.k ? <span key={i} className={`hm-c-${p.k}`} data-by={p.by ? l.part : undefined}>{pieceText(p, 0)}</span> : p.t))}</code>
          </li>
        ))}
      </ol>
      <div className="hm-code-more">
        <div className="hm-asks" role="group" aria-label={t('site.home.codeAsks')}>
          {SWAPS.map((s, i) => <button key={s.clip} type="button" className="ld-pill ld-pill-line hm-ask" data-swap={i} data-swap-src={clipSrc(s.clip) ?? undefined} data-name={t('site.home.code')} data-playing="false" aria-pressed={i === 0}><Tri />{t(`site.home.swap${i}` as MessageKey)}</button>)}
        </div>
        <details className="hm-claude">
          <summary><h3 id="hm-claude">{t('site.home.claude')}</h3></summary>
          <p>{rich('site.home.claudeSub', { url: MCP_URL, guide: (c) => <a href={href('/guides/claude-music')}>{c}</a> })}</p>
          <ol>{claudeSteps().map((s) => <li key={s.title}><b>{s.title}</b> {s.text}</li>)}</ol>
        </details>
      </div>
    </section>
  );
}

/** The ready tracks, folded: each a recording with the sentence that asks for its sound ("Make it mine" writes it in the box). */
export function ReadyList({ make }: { make: boolean }) {
  return (
    <section className="hm-sec" aria-labelledby="hm-hear">
      <details className="hm-ready">
        <summary><h2 id="hm-hear">{t('site.home.hear')}</h2></summary>
        <ul className="hm-rows">
          {readyTracks().map((r) => (
            <li key={r.id}>
              <ReadyRow track={r} />
              {make && <a className="hm-link" href="#ld-title" data-mine={r.ask} data-mine-id={r.id}>{t('site.home.mine')}</a>}
            </li>
          ))}
        </ul>
      </details>
      {make && (
        <div className="hm-also">
          {/* today's track: shown once the machine says there is one (startHere.ts) */}
          <p data-start-today hidden>
            <button type="button" className="ld-pill ld-pill-line hm-sound" data-today-play data-playing="false" data-cover="maqam" aria-label={t('site.home.startToday')}><Tri /><span data-today-word>{t('site.home.startPlay')}</span></button>
            <b>{t('site.home.startToday')}</b> <span data-today-line />
          </p>
          <p><a className="hm-link" href={href(SOMEONE_OPEN)} data-start-card="someone">{t('site.home.startSomeone')}</a> <span>{t('site.home.startSomeoneText')}</span></p>
        </div>
      )}
    </section>
  );
}

/** A ready track's row: its cover with Play, its name, its sentence and its length (the time so far while it plays: readyTracks.ts). */
function ReadyRow({ track }: { track: ReadyTrack }) {
  const src = clipSrc(track.clip);
  if (!src) return null;
  const total = clock(CLIP_FILES[track.clip]?.seconds ?? 0);
  return (
    <button type="button" className="ld-song ld-song-row hm-row" data-listen={src} data-name={track.name} data-cover={track.cover} data-song-tile={track.clip.replace(/^teaser-/, '')} data-playing="false"
      aria-label={t('site.home.listen', { name: track.name })}>
      <span className={`ld-cover hm-cover-${track.cover}`}><span className="ld-cover-play" aria-hidden="true" /></span>
      <span className="ld-song-name">{track.name} <span className="hm-row-secs" data-secs data-total={total}>{total}</span></span>
      <span className="ld-song-sound">{t('common.quoted', { text: track.ask })}</span>
    </button>
  );
}
