import '../tokens.css';
// The public site's only client entry: styles, fonts, sign-in (email codes, in-app browsers), the home page's song box
// (landing/tryBox.ts), tap counts (track.ts), Umami's recorder (recorder.ts), the sign-in error line and the Listen buttons.
// No React, no CodeMirror, no Strudel: the pages arrive prerendered (scripts/prerender.mjs).
import '@fontsource-variable/geist-mono';
import '../app.css';
import '../landing/landing.css';
import '../landing/learn/live.css';
import '../landing/home.css';
import '../landing/useCase.css';
import '../landing/worlds.css';
import '../songs/trackOrb.css';
import '../landing/made/made.css';
import '../landing/filetools/filetools.css';
import '../landing/developers.css';
import '../landing/madeForYou.css';
import './site.css';
import { showSignInError } from './signInError';
import { showFormStatus } from '../landing/SoonForms';
import { copyProblemReports, prefillContact, prefillProblem, prefillRequest } from '../landing/contactPrefill';
import { installExampleChanges } from '../landing/learn/exampleChange';
import { installLiveGuide } from '../landing/learn/liveCode';
import { installListen } from '../landing/learn/listen';
import { installTools } from '../landing/made/toolClient';
import { installCommands } from './commandsList';
import { installSignIn } from './inAppBrowser';
import { installRecorder } from './recorder';
import { installTracking } from './track';
import { installSongTaps, installTryBox } from '../landing/tryBox';
import { prefillAsk } from '../landing/askPrefill';
import { installReadyTracks } from '../landing/readyTracks';
import { installStartHere } from '../landing/startHere';
import { reloadIfStale, watchForNewBuild } from './staleBuild';
import { installErrorReports } from '../errorReports';
import { installPageChecks } from '../landing/pageChecks';
import { lang, loadLang } from '../i18n';
import { installLangSwitch, redirectTarget } from '../i18n/choose';
import { loadOptional } from './optionalPart';

// the visitor's language (i18n/choose.ts): the server already moved a request with a saved choice or an Arabic
// browser; this covers pages served without it (a cached copy, the preview server)
const moveTo = redirectTarget();
if (moveTo) location.replace(moveTo);
// the switcher's links save the choice when followed
installLangSwitch(document);
// the words of the page's scripts (sign-in sheet, song box): Arabic pages load theirs first
void loadLang(lang()).catch(() => {}).then(start);

function start() {
  // uncaught errors go to our own server (errorReports.ts)
  if (import.meta.env.PROD) { installErrorReports(); installPageChecks(document); }
  // a stored copy of an older build (TikTok's preloaded landing page) reloads into the current one
  void reloadIfStale();
  watchForNewBuild(document, window);

  installSignIn(document);
  // the daily track's "Make your own from this" (/?ask=<words>): the words in the home page's box
  prefillAsk(document, location, history);
  // the home page's song box: a song before signing up (or the way to sign up)
  void installTryBox(document);
  installSongTaps(document);
  // the home page's ready tracks: the time on the row that plays, "Make it mine"
  installReadyTracks(document);
  // the home page's "Or start here": today's track while there is one, and its Play
  installStartHere(document);
  installTracking(document);
  // Umami's replays and heatmaps: the public pages only (recorder.ts)
  installRecorder(document);
  showSignInError(document, location.search);
  showFormStatus(document, location.search);
  prefillProblem(document, location.search);
  prefillRequest(document, location.search);
  copyProblemReports(document, location.search);
  void prefillContact(document, location.search);
  installListen(document);
  // the game table (/table): its room, made live at once; a tap before that is kept (public/theme.js) and played
  const room = document.querySelector<HTMLElement>('[data-table-room]');
  if (room) void loadOptional(() => import('../table/mountPublic'), (m) => m.mountTable(document));
  // the Learn pages: one free change of an example
  installExampleChanges(document);
  // the guides' live editor: Edit on every example (the editor itself loads with the first tap)
  installLiveGuide(document);
  // the "Made for" pages' tools (chords, loops): only where a page has one
  installTools(document);
  // the tools for the visitor's own files (loop, length, loudness): only where a page has one
  if (document.querySelector('[data-file-tool]')) void loadOptional(() => import('../landing/filetools/client'), (m) => m.installFileTools(document));
  void installCommands(document);
  // the home page's moving parts (the first screen's motion, the phone's "Now playing" pill, the orb on the beat), after it shows
  if (document.querySelector('.ld-home')) void loadOptional(() => import('../landing/homeScroll'), (m) => m.installHome(document));
  // the server's prices, if they differ from the prerendered ones
  void loadOptional(() => import('./prices'), (m) => m.loadPrices(document));
}
