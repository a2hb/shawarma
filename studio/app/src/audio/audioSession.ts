// iOS Safari plays Web Audio in the "ambient" audio session by default, the one the ring/silent switch
// mutes: with the switch on silent a song plays (the playhead moves) but nothing is heard. Asking for the
// "playback" session (navigator.audioSession, Safari 17+) makes it sound like a music app instead, and
// pauses other apps' music while it plays (WebKit bug 237322, comment 6).
//
// It has to be set in the app's own page: in the song runtime (a sandboxed, cross-origin frame without
// microphone access) WebKit ignores the setter (DOMAudioSession::setType, WebKit bug 249577). The type
// belongs to the whole page, so the runtime's AudioContext follows it.

type AudioSessionNavigator = { audioSession?: { type: string } };

/** Ask for the "playback" audio session (before anything sounds); false where the browser has none. */
export function preferPlaybackSession(nav: AudioSessionNavigator | undefined = globalThis.navigator as AudioSessionNavigator | undefined): boolean {
  const session = nav?.audioSession;
  if (!session) return false;
  try {
    if (session.type !== 'playback') session.type = 'playback';
    return session.type === 'playback';
  } catch {
    return false;   // a page without one (detached) throws InvalidStateError
  }
}
