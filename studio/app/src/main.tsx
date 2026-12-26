import { createRoot } from 'react-dom/client';
import { Root } from './Root';
import { CrashScreen } from './feedback/CrashScreen';
import { installTooltips } from './shell/tooltips';
import { installListen } from './landing/learn/listen';
import { installErrorReports } from './errorReports';
import { installPageChecks } from './landing/pageChecks';
import '@fontsource-variable/geist-mono';
import './tokens.css';
import './app.css';
import { lang, loadLang, setLang } from './i18n';
import { redirectTarget } from './i18n/choose';
import { watchInstallPrompt } from './push/installPrompt';
import { listenForOpen } from './push/pushClient';

// the installable app (push/): Chromium's install offer is held for the card, a tapped message opens its track here,
// and an Arabic page names its own manifest and Home Screen title
watchInstallPrompt();
listenForOpen();
if (lang() === 'ar') {
  document.querySelector('link[rel="manifest"]')?.setAttribute('href', '/manifest.ar.webmanifest');
  document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', 'شاورما');
}

// the visitor's language (i18n/choose.ts): a saved choice or an Arabic browser may move this page to its twin first
const moveTo = redirectTarget();
if (moveTo) location.replace(moveTo);
else {
  setLang(lang());
  // Arabic pages load their words first (a chunk of their own); a failed load falls back to English
  void loadLang(lang()).catch(() => {}).then(() => {
    // a screen that fails to draw shows the crash screen (Reload, Report this problem), not a blank page
    createRoot(document.getElementById('root')!).render(<CrashScreen><Root /></CrashScreen>);
  });
}
installTooltips();
// the Listen buttons of the landing page, when the app shows it (signed out)
installListen(document);
// production builds send uncaught errors to our own server.
if (import.meta.env.PROD) { installErrorReports(); installPageChecks(document); }
// hosted builds with VITE_SENTRY_DSN report errors (src/monitoring.ts); nothing is loaded otherwise
void import('./monitoring').then((m) => m.initMonitoring()).catch(() => {});
