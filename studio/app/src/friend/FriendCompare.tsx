// "Pass the track", the maker hears both. A laptop: the two versions side by side in the Track panel, each with its
// parts picture and its own Play, and under them the card with Before / Theirs, Keep mine and Keep theirs. A phone:
// the same choice as a bar docked on the message box, in the review bar's place. Listening saves nothing; the
// maker's own version is safe until they press Keep theirs.
import { useMemo, type ReactNode } from 'react';
import { tapControls } from '@shawarma/shared';
import { friend, friendOffer, picked, useFriend } from './store';
import { friendWords } from './words';
import { Parts } from '../songs/SongPage';
import { trackPicture } from '../songs/parts';
import { t } from '../i18n';
import './friend.css';

const PlayIcon = () => <svg className="ic ic-5" viewBox="0 0 20 20" aria-hidden="true"><path d="M6.5 4.2v11.6L16 10z" fill="currentColor" /></svg>;
const StopIcon = () => <svg className="ic ic-5" viewBox="0 0 20 20" aria-hidden="true"><rect x="5.5" y="5.5" width="9" height="9" rx="1.5" fill="currentColor" /></svg>;

export function FriendCompare(props: {
  projectId: string | null;
  name: string;
  /** The maker's track as it is in the editor: what Before plays and draws. */
  code: string;
  phone?: boolean;
  /** A phone: the More button, at the end of the bar's first row (the bar stands in the play bar's place). */
  more?: ReactNode;
  /** A phone: the round Play while stopped, where an iPhone's first tap for sound lands (the runtime lies over it, client.ts primeOver). */
  playButton?(el: HTMLButtonElement | null): void;
  /** The laptop's Code view: the choice alone, over the code (the pictures are in the Player view). */
  compact?: boolean;
  /** Sound is locked, and it says so (an iPhone before its first tap on Play): no play now. */
  locked?(): boolean;
}) {
  const s = useFriend();
  const on = friendOffer(s, props.projectId);
  const v = on ? picked(s) : null;
  const mine = useMemo(() => (v ? trackPicture(props.code) : null), [v, props.code]);
  const theirs = useMemo(() => (v ? (v.taps ? trackPicture(v.code, v.baseCode, v.taps) : trackPicture(v.code, props.code)) : null), [v, props.code]);
  if (!v || !mine || !theirs) return null;
  const words = friendWords(v, props.code);
  const who = v.by ?? t('chat.pass.aFriend');
  const hear = (which: 'mine' | 'theirs') => { if (s.playing !== which && props.locked?.()) return; void friend.hear(which); };
  const compare = (
    <div className="segmented" role="group" aria-label={t('studio.change.compare')}>
      <button type="button" aria-pressed={s.playing === 'mine'} onClick={() => hear('mine')}>{t('studio.change.before')}</button>
      <button type="button" aria-pressed={s.playing === 'theirs'} onClick={() => hear('theirs')}>{t('chat.pass.theirs')}</button>
    </div>
  );
  const keep = <>
    <button type="button" className="btn btn-outline" disabled={s.busy} onClick={() => void friend.keepMine()}>{t('chat.pass.keepMine')}</button>
    <button type="button" className="btn btn-primary" disabled={s.busy} onClick={() => void friend.keepTheirs()}>{t('chat.pass.keepTheirs')}</button>
  </>;
  const quiet = (
    <p className="friend-quiet">
      <button type="button" className="link-button" disabled={s.busy} onClick={() => friend.later()}>{t('chat.pass.later')}</button>
      <button type="button" className="link-button" disabled={s.busy} onClick={() => void friend.report()}>{t('chat.pass.report')}</button>
    </p>
  );
  const status = s.playing === 'theirs' ? t('chat.pass.playingTheirs') : s.playing === 'mine' ? t('chat.pass.playingMine') : t('chat.pass.safe');
  const problem = s.error && <p className="review-problem"><span role="alert" className="err-text">{s.error}</span></p>;
  if (props.phone) {
    return (
      <section className="player-change player-change-phone review-bar friend-bar" aria-label={t('chat.pass.barTitle')}>
        <div className="review-head">
          <button type="button" ref={s.playing ? undefined : props.playButton} className={`player-play${s.playing ? ' on' : ''}`} aria-label={t(s.playing ? 'studio.phone.pause' : 'studio.player.play')}
            onClick={() => (s.playing ? friend.stop() : hear('theirs'))}>
            {s.playing ? <StopIcon /> : <PlayIcon />}
          </button>
          <button type="button" className="player-change-text" aria-pressed={s.playing === 'theirs'} onClick={() => hear('theirs')}>
            <strong>{v.by ? t('chat.pass.barTitleBy', { by: v.by }) : t('chat.pass.barTitle')}</strong>
            <span>{status}</span>
          </button>
          {props.more}
        </div>
        {problem}
        {compare}
        <div className="player-change-actions">{keep}</div>
        {quiet}
      </section>
    );
  }
  const side = (which: 'mine' | 'theirs') => {
    const playing = s.playing === which;
    // a tempo the code works out for itself is not known here: no number then
    const tempo = tapControls(which === 'mine' ? props.code : v.code).tempo;
    const bpm = tempo.max > tempo.min ? (which === 'mine' ? tempo.bpm : words.bpm) : null;
    return (
      <div className={`ver${playing ? ' on' : ''}`} data-ver={which}>
        <div className="ver-head">
          <button type="button" className={`player-play${playing ? ' on' : ''}`} onClick={() => hear(which)}
            aria-label={t(playing ? 'chat.pass.stopSide' : 'chat.pass.playSide', { side: which === 'mine' ? t('studio.change.before') : t('chat.pass.theirs') })}>
            {playing ? <StopIcon /> : <PlayIcon />}
          </button>
          <div>
            <strong>{which === 'mine' ? t('studio.change.before') : t('chat.pass.theirs')}</strong>
            <span>{[which === 'mine' ? t('chat.pass.yours') : who, ...(bpm === null ? [] : [t('chat.pass.bpm', { bpm })]), ...(playing ? [t('chat.pass.playing')] : [])].join(' · ')}</span>
          </div>
        </div>
        <Parts picture={which === 'mine' ? mine : theirs} playing={playing} />
      </div>
    );
  };
  const choice = (
    <div className="friend-choice">
      <div className="friend-choice-text">
        <strong>{v.by ? t('chat.pass.choiceTitleBy', { by: v.by, name: props.name }) : t('chat.pass.choiceTitle', { name: props.name })}</strong>
        <span>{(() => { const w = words.long.join(t('chat.pass.listJoin')); return `${w.charAt(0).toLocaleUpperCase()}${w.slice(1)}. ${status}`; })()}</span>
        {problem}
      </div>
      <div className="player-change-actions">{compare}{keep}</div>
      {quiet}
    </div>
  );
  if (props.compact) return choice;
  return (
    <section className="player friend-compare" aria-label={t('chat.pass.barTitle')}>
      <div className="player-head">
        <div className="player-title">
          <h2>{props.name}</h2>
          <p className="player-meta"><span>{v.by ? t('chat.pass.metaBy', { by: v.by }) : t('chat.pass.meta')}</span><span>{t('chat.pass.sideBySide')}</span></p>
        </div>
      </div>
      <div className="side">{side('mine')}{side('theirs')}</div>
      {choice}
    </section>
  );
}
