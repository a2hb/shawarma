// The installable app and its one ask for messages. The rules, pure (rules.test.ts); AppAsk.tsx draws by them, and
// chat/asks.ts places them as the two weakest cards.
//
// THE INSTALL CARD ("Keep Shawarma on your Home Screen"): once per device, at a good moment, never on the first screen.
//   when the open track's chat holds a kept change, the chat is settled and quiet (no reply running, not the
//     welcome-back block, not the question screen), and no stronger card asks something (chat/asks.ts: it is the
//     LOWEST of them all).
//   how Chromium (Android, desktop) with its install offer. Anything else (Firefox, Safari on a Mac, Chromium
//     without its offer): no card.
//   never     in an in-app browser (TikTok, Instagram, Snapchat…: they cannot install), in the installed app itself, or
//             again after it was shown once on this device (shown = done; "Not now" just closes it).
// THE ASK FOR MESSAGES ("Tell me when something happens to my track"): once per device, the same quiet moment.
//   when      messages are on (the server has its keys), this browser can take them (iPhone: only the installed app),
//             it is not subscribed yet and not blocked, and the install card is not due here: in the installed app, or a
//             desktop/Android browser that will not show the install card. Never in the same visit as the install card.
//   how       a quiet card with the two kinds named; the browser's own permission prompt opens only after "Yes".
import { inAppBrowser } from '@shawarma/shared/src/inAppBrowser';

export type InstallWay = 'prompt' | 'ios';
export type AppAskKind = 'install' | 'push';

/** iPhone, iPad (an iPad says "Macintosh" but has touch), iPod. */
export const isIos = (ua: string, touchPoints = 0) => /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);

export interface Device {
  ua: string;
  touchPoints?: number;
  /** Running as the installed app (display-mode standalone, or iOS's navigator.standalone). */
  standalone: boolean;
  /** Chromium offered to install (a `beforeinstallprompt` event is held, push/installPrompt.ts). */
  canPrompt: boolean;
  /** The browser has service workers, the Push API and notifications. */
  pushApi: boolean;
}

/** How this device can be installed from the card, or null: no card here. */
export function installWay(d: Device): InstallWay | null {
  if (d.standalone || inAppBrowser(d.ua)) return null;
  if (d.canPrompt) return 'prompt';
  if (isIos(d.ua, d.touchPoints)) return 'ios';
  return null;
}

/** Whether this browser can take push messages at all (on iPhone and iPad only the installed app can). */
export function pushPossible(d: Device): boolean {
  if (!d.pushApi || inAppBrowser(d.ua)) return false;
  return !isIos(d.ua, d.touchPoints) || d.standalone;
}

export interface AskState {
  device: Device;
  /** The moment is right: a kept change in this track's chat, the chat settled, nothing running. */
  moment: boolean;
  /** What this device remembers: each card is shown once. */
  memory: { install?: string; push?: string };
  /** The card already on screen in this visit (it stays until it is answered or the moment passes). */
  showing: AppAskKind | null;
  /** The install card was on screen in this visit: the ask for messages waits for another visit. */
  installShownThisVisit: boolean;
  /** Messages: on at the server, and this browser's permission and subscription. */
  push: { on: boolean; permission: NotificationPermission | 'unsupported'; subscribed: boolean };
}

/** Which of the two may show now (chat/asks.ts decides whether a stronger card wins); null: neither. */
export function appAsk(s: AskState): AppAskKind | null {
  if (!s.moment || inAppBrowser(s.device.ua)) return null;
  const way = installWay(s.device);
  const installDue = way !== null && (!s.memory.install || s.showing === 'install');
  if (installDue) return 'install';
  const pushDue = s.push.on && pushPossible(s.device) && s.push.permission !== 'denied' && s.push.permission !== 'unsupported'
    && !s.push.subscribed && !s.installShownThisVisit && (!s.memory.push || s.showing === 'push');
  return pushDue ? 'push' : null;
}
