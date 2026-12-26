// The lock screen and the headset's buttons: play, fade out, next and previous scene, with the scene's name. A
// browser shows these only for a page with a media element, so a silent one runs while the table sounds; on a phone
// it is also what keeps a page's sound alive with the screen off, where the phone allows it.
import { t } from '../i18n';
import { currentTable, musicOff, offAll, playScene, sceneOf, subscribeTable, tableState, toggleMusic } from './store';

/** A second of silence as a WAV. */
export function silence(sr = 8000): Blob {
  const b = new ArrayBuffer(44 + sr * 2), v = new DataView(b);
  const w = (at: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + sr * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, sr * 2, true);
  return new Blob([b], { type: 'audio/wav' });
}
/** The scene `by` places on in the order of the board (it goes round). */
export function step(by: 1 | -1): void {
  const all = currentTable()?.scenes ?? [];
  if (!all.length) return;
  const s = tableState();
  const at = all.findIndex((x) => x.id === (s.next ?? s.scene ?? s.last));
  void playScene(all[at < 0 ? 0 : (at + by + all.length) % all.length].id);
}

let on = false;
/** `follow`: a player at someone else's table may only stop their own sound. */
export function keepSession(o: { stop?: () => void } = {}): () => void {
  if (on || typeof Audio === 'undefined' || !('mediaSession' in navigator)) return () => {};
  on = true;
  const ms = navigator.mediaSession;
  const el = new Audio();
  const url = URL.createObjectURL(silence());
  el.src = url; el.loop = true;
  let shown = '';
  const sync = () => {
    const s = tableState();
    const music = s.scene !== null || s.next !== null;
    const any = music || Object.values(s.amb).some((x) => x > 0);
    if (any && el.paused) void el.play().catch(() => { /* before the first tap in the page: the next tap */ });
    if (!any && !el.paused) el.pause();
    ms.playbackState = any ? 'playing' : 'paused';
    const name = sceneOf(s.next ?? s.scene)?.name ?? t('table.ambience');
    if (any && name !== shown && !o.stop) { shown = name; ms.metadata = new MediaMetadata({ title: name, artist: currentTable()?.name ?? '', album: t('table.name'), artwork: [{ src: '/icon-512.png', sizes: '512x512', type: 'image/png' }] }); }
    if (any && o.stop && !shown) { shown = '-'; ms.metadata = new MediaMetadata({ title: t('table.name') }); }
  };
  const off = subscribeTable(sync);
  const tap = () => sync();
  window.addEventListener('pointerup', tap, true);
  const set = (a: MediaSessionAction, f: (() => void) | null) => { try { ms.setActionHandler(a, f); } catch { /* not known here */ } };
  set('play', o.stop ? null : () => { if (!tableState().scene) toggleMusic(); });
  set('pause', o.stop ?? (() => (tableState().scene ? musicOff() : offAll())));
  set('stop', o.stop ?? (() => offAll()));
  if (!o.stop) { set('nexttrack', () => step(1)); set('previoustrack', () => step(-1)); }
  return () => { on = false; off(); window.removeEventListener('pointerup', tap, true); el.pause(); URL.revokeObjectURL(url); for (const a of ['play', 'pause', 'stop', 'nexttrack', 'previoustrack'] as const) set(a, null); };
}
