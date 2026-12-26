// This browser and push messages (the rules: rules.ts; the server: server/src/push). One small store the ask card
// and Settings read (usePush).
//
//  - Nothing happens on load unless this browser was subscribed before: then the subscription is sent again (the
//    push service may have changed its address; the server notes the device was seen, which the "free changes are
//    back" rule reads). A subscription the server no longer has (signed out on this device, turned off elsewhere, the
//    push service said it was gone) is dropped here too: it is never brought back without a new yes.
//  - The worker (public/sw.js) is registered only when the person says yes; messages off at the server (no keys, or the
//    kill switch) unregister it.
//  - enable() must run straight from a tap: the browser's permission prompt opens first, before anything else.
import { useSyncExternalStore } from 'react';
import { deletePushSubscription, getPush, savePushSubscription, setPushPrefs } from '../api';

export interface PushState {
  /** The server answered. */
  loaded: boolean;
  /** Messages are on at the server (its keys are set). */
  on: boolean;
  publicKey: string | null;
  prefs: { friend: boolean; free: boolean };
  /** This browser's permission ('unsupported': no Push API here). */
  permission: NotificationPermission | 'unsupported';
  /** This browser has a subscription the server knows. */
  subscribed: boolean;
}

export const WORKER_URL = '/sw.js';

const supported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const permissionNow = (): PushState['permission'] => (supported() ? Notification.permission : 'unsupported');

let state: PushState = { loaded: false, on: false, publicKey: null, prefs: { friend: true, free: true }, permission: 'unsupported', subscribed: false };
const listeners = new Set<() => void>();
const set = (next: Partial<PushState>) => { state = { ...state, ...next }; for (const l of listeners) l(); };

export const pushState = () => state;
export function usePush(): PushState {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state, () => state);
}

const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; } };

async function ourRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!supported()) return null;
  const regs = await navigator.serviceWorker.getRegistrations().catch(() => []);
  return regs.find((r) => (r.active ?? r.installing ?? r.waiting)?.scriptURL.endsWith(WORKER_URL)) ?? null;
}

let loading: Promise<void> | null = null;
/** Reads the server's answer and this browser's subscription, once per page (call again with `again` after a change). */
export function loadPush(again = false): Promise<void> {
  if (loading && !again) return loading;
  loading = (async () => {
    const info = await getPush().catch(() => ({ on: false as const }));
    const reg = await ourRegistration();
    if (!info.on) {
      // off at the server: no worker stays behind on this device
      if (reg) { await (await reg.pushManager.getSubscription().catch(() => null))?.unsubscribe().catch(() => {}); await reg.unregister().catch(() => {}); }
      set({ loaded: true, on: false, publicKey: null, permission: permissionNow(), subscribed: false });
      return;
    }
    let subscribed = false;
    const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
    if (sub && permissionNow() === 'granted') {
      if (info.devices.includes(sub.endpoint)) {
        await savePushSubscription(sub.toJSON(), zone()).catch(() => {});
        subscribed = true;
      } else {
        // the server dropped it (sign-out here, "Turn off" elsewhere, gone at the push service): no silent way back
        await sub.unsubscribe().catch(() => {});
      }
    }
    set({ loaded: true, on: true, publicKey: info.publicKey, prefs: info.prefs, permission: permissionNow(), subscribed });
  })();
  return loading;
}

const keyBytes = (b64u: string) => {
  const s = atob(b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64u.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

/** "Yes": the browser's permission prompt, then the worker and the subscription. Run it straight from a tap. */
export async function enablePush(): Promise<'on' | 'denied' | 'failed'> {
  if (!supported() || !state.publicKey) return 'failed';
  const permission = await Notification.requestPermission();
  set({ permission });
  if (permission !== 'granted') return 'denied';
  try {
    await navigator.serviceWorker.register(WORKER_URL, { scope: '/', updateViaCache: 'none' });
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(state.publicKey) });
    await savePushSubscription(sub.toJSON(), zone());
    set({ subscribed: true });
    return 'on';
  } catch {
    return 'failed';
  }
}

/** "Turn off on this device": the subscription goes here and at the server, and the worker with it. */
export async function disablePush(): Promise<void> {
  const reg = await ourRegistration();
  const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
  if (sub) {
    await deletePushSubscription(sub.endpoint).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  }
  await reg?.unregister().catch(() => {});
  set({ subscribed: false });
}

/** A Settings switch per kind (for the account). */
export async function setPushKind(kind: 'friend' | 'free', on: boolean): Promise<void> {
  const r = await setPushPrefs({ [kind]: on });
  set({ prefs: r.prefs });
}

/** A tapped message, with the app open: the worker asks this page to open the track (public/sw.js). */
export function listenForOpen(win: Window = window): void {
  if (!('serviceWorker' in win.navigator)) return;
  win.navigator.serviceWorker.addEventListener('message', (e: MessageEvent) => {
    const m = e.data as { type?: unknown; url?: unknown } | null;
    if (m?.type !== 'shawarma-open' || typeof m.url !== 'string' || !m.url.startsWith('/') || m.url.startsWith('//') || m.url.startsWith('/\\')) return;
    win.location.assign(m.url);
  });
}
