// "Pass the track", in the maker's chat: when a friend sent a version of this track back, a quiet line ("A friend
// changed your track and sent it back") and a card that says what changed. The versions themselves are compared
// beside the chat on a laptop and in the bar on a phone's message box (FriendCompare). Several friends: a short
// list, newest first; answering one leaves the others. ChatPanel mounts this in one line and gives it its own props
// as the `host` (the editor's code, play, save).
import { useEffect, useLayoutEffect } from 'react';
import type { VersionMeta } from '@shawarma/shared';
import { friend, picked, useFriend, type FriendHost } from './store';
import { changedSinceShare, friendWords } from './words';
import { t } from '../i18n';
import './friend.css';

const WaveIcon = () => <svg className="ic ic-5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M4 9v2M7 6.5v7M10 4v12M13 6.5v7M16 9v2" /></svg>;

export function FriendCard(props: {
  projectId: string | null;
  /** The track's name. */
  name: string;
  host: FriendHost & { hosted?: unknown };
  phone: boolean;
  /**
   * A stronger card asks the person something now (the weekly limit card, a named test's ask; chat/asks.ts): the
   * version waits. Only the quiet line shows, with no card and nothing to tap, until that card is gone.
   */
  waits?: boolean;
  /** A phone: the card opens the track's sheet. */
  onOpenTrack?(): void;
  /** "Keep theirs" (or its Undo) saved a version: the chat's own list of versions learns it. */
  onKept(v: VersionMeta): void;
  /**
   * What this draws changed size (the versions came from the server after the chat was in, one was answered, the
   * card gave way to its line): the chat keeps its newest thing in view for a reader who is at the bottom.
   */
  onGrew?(): void;
}) {
  const s = useFriend();
  const hosted = Boolean(props.host.hosted);
  friend.attach(props.host, props.onKept);
  useEffect(() => { if (hosted) void friend.load(props.projectId); }, [props.projectId, hosted]);
  const here = hosted && props.projectId !== null && s.projectId === props.projectId;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { props.onGrew?.(); }, [here, s.versions.length, s.pick, s.done?.what, s.later, props.waits]);
  if (!hosted || !props.projectId || s.projectId !== props.projectId) return null;
  const v = picked(s);
  const done = s.done && (
    <p className="msg-note friend-done" role="status">
      {s.done.what === 'theirs' ? t('chat.pass.keptTheirs') : s.done.what === 'mine' ? t('chat.pass.keptMine') : s.done.what === 'reported' ? t('chat.pass.reported') : t('chat.pass.undone')}
      {s.done.what === 'theirs' && <> <button type="button" className="link-button" disabled={s.busy} onClick={() => void friend.undo()}>{t('studio.change.undo')}</button></>}
    </p>
  );
  if (!v) return done || null;
  // the maker's track as it is now: the words are read against it, and the card says when it is not the shared one any more
  const present = props.host.getCode();
  const words = friendWords(v, present);
  const since = changedSinceShare(v, present) && <p className={props.phone ? 'msg-note friend-since' : 'diff-note friend-since'} data-friend-since="">{t('chat.pass.changedSince')}</p>;
  const line = v.by ? t('chat.pass.lineBy', { by: v.by }) : t('chat.pass.line');
  if (props.waits) {
    // put off with "Later": the line keeps the way back to the two versions
    const back = s.later && <> <button type="button" className="link-button" onClick={() => friend.show()}>{t('chat.pass.compare')}</button></>;
    return <>{done}{props.phone ? <div className="msg ai friend-line" data-friend-waits="">{line}{back}</div> : <p className="msg-note friend-line" data-friend-waits="">{line}{back}</p>}</>;
  }
  const others = s.versions.length > 1 && (
    <ul className="friend-list" aria-label={t('chat.pass.listLabel')}>
      {s.versions.map((x) => (
        <li key={x.id}>
          <button type="button" className="btn btn-outline" aria-pressed={x.id === v.id} onClick={() => friend.pick(x.id)}>
            <strong>{x.by ?? t('chat.pass.aFriend')}</strong><span>{friendWords(x).short.join(' · ')}</span>
          </button>
        </li>
      ))}
      {s.more > 0 && <li className="friend-more">{t('chat.pass.more', { count: s.more })}</li>}
    </ul>
  );
  if (props.phone) {
    return (
      <>
        {done}
        <div className="msg ai friend-line">{line}</div>
        <div className="msg-kept back-card" data-friend-card="">
          {/* put off with "Later": the card brings the bar back; else it opens the track's sheet, as the track's own card does */}
          <button type="button" className="track-card" onClick={() => (s.later ? friend.show() : props.onOpenTrack?.())}>
            <span className="track-card-tile"><WaveIcon /></span>
            <span className="track-card-text">
              <strong>{t('chat.pass.cardName', { name: props.name })}</strong>
              <span><b>{t('chat.pass.sentBackTag')}</b> · {words.short.join(' · ')}</span>
            </span>
          </button>
        </div>
        {since}
        {others}
      </>
    );
  }
  return (
    <>
      {done}
      <p className="msg-note friend-line">{line}</p>
      <section className="diffcard friend-card" data-friend-card="" aria-label={t('chat.pass.barTitle')}>
        <header className="diffcard-head">
          <span className="diffcard-title">{v.by ? t('chat.pass.cardTitleBy', { by: v.by, name: props.name }) : t('chat.pass.cardTitle', { name: props.name })}</span>
          <span className="pill ok">{t('studio.player.new')}</span>
        </header>
        <ul className="diff-summary">{words.long.map((w, i) => <li key={i}>{w}</li>)}</ul>
        {others}
        {since}
        <p className="diff-note">{t('chat.pass.cardNote')}</p>
        {s.later && <p className="diff-note"><button type="button" className="link-button" onClick={() => friend.show()}>{t('chat.pass.compare')}</button></p>}
      </section>
    </>
  );
}
