import { selfHostedPacksUrl } from '@shawarma/shared';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { scrubEnvCredentials, streamClientFor, verifyAnthropicKey } from './ai/anthropic';
import { backupFromEnv, backupReachability, backupStreamClient, withBackup } from './ai/fallback';
import { ThreadMemory, withThreads } from './ai/threads';
import type { ClientOptions } from './ai/agent';
import { APP_PORTS, CACHE_DIR, FILES_ROOT, PORT, PROJECTS_ROOT, UPLOADS_DIR } from './config';
import { appSettings, live, setting } from './appSettings/store';
import { fakeClient } from './ai/fake';
import { fakeBoardScript } from './ai/fakeBoard';
import { defaultKeyStore, MemoryKeyStore } from './ai/keystore';
import { UsageLedger } from './ai/usage';
import { ensureUser, localOwner, ownerEmail } from './auth/context';
import { createDb, DEFAULT_DATABASE_URL, migrate } from './db';
import { prewarm } from './check/client';
import { LocalFileStore } from './files';
import { createApp } from './http/routes';
import { feedAudioHandlers, syncFeedAudio } from './feeds/audio';
import { tellMachinePages } from './feeds/indexNow';
import { startSweep } from './feeds/sweep';
import { googleConnectedAppsTokens, indexNowKey, pingIndexNow } from './http/aiFiles';
import { sweepAllExportLeftovers, sweepUploads } from './http/exports';
import { startWorker, type JobHandlers } from './jobs/queue';
import { sweepRenderTmp } from './jobs/renderTmp';
import { ensureRecurring, RECURRING_JOBS } from './jobs/recurring';
import { LIMITS, purgeRateLimits } from './auth/limits';
import { loadModeConfig, ModeConfigError, type ModeConfig } from './auth/mode';
import { purgeExpiredSessions, sampleTokens } from './auth/sessions';
import { polarFromEnv } from './billing/config';
import { umamiFromHtml, umamiRevenueSink } from './billing/revenue';
import { sarAvailable } from './billing/localPrice';
import { SA_RANGES_META } from './billing/saRanges';
import { resolveFreeTasteDailyCap, resolveGlobalDailyCap, resolveTrialDailyCap } from './billing/plans';
import { createSyncPlanHandler, SYNC_PLAN_JOB } from './billing/sync';
import { issueCertificate } from './certificates/store';
import { purgeFreeDownloads, renderDownload, takeFile } from './billing/entitlements';
import { purgeUnpaidTrackCheckouts } from './billing/trackPurchase';
import { localEmbedderIfPresent, searchJobHandlers, type SearchSetup } from './search/wire';
import { ProjectStore } from './projects/store';
import { PURGE_TRASH_JOB, purgeTrash } from './projects/purge';
import { EXPIRE_EXPORTS_JOB, expireExports } from './projects/exportRetention';
import { SettingsFile } from './settings';
import { log } from './log';
import { initErrorReporting, installProcessHandlers, rateLimitedAlert, setErrorSink } from './monitoring';
import { purgeErrors, serverErrorSink } from './operator/errors';
import { alertSender } from './alerts';
import { mailerFromEnv } from './email/mailer';
import { purgeSignInCodes } from './auth/emailCode';
import { purgeLaptopLinks } from './auth/laptopLink';
import { purgeBoards } from './table/boards';
import { purgeVisitorSongs } from './demo/tryRoutes';
import { archiveAssets } from './http/assetArchive';
import { comebackConfig } from './email/comeback';
import { weeklyConfig } from './email/weekly';
import { dailyConfig } from './daily/machine';
import { libraryConfig, loopConfig } from './library/machine';
import { OPERATOR_HOURLY_JOB, operatorHourlyHandler, SEND_EMAIL_JOB, sendEmailHandler } from './email/jobs';
import { liveMachines, MACHINE_LOCK_MS, MACHINES_JOB, machinesRunHandler, purgeMachineRuns } from './machines/jobs';
import { fakeRender } from './agentApi/fakeRender';
import { purgeAgentApi } from './agentApi';
import { gameFilesLimit } from './http/gameGate';
import { exportRoom, partsPackLimit } from './http/hosted';
import { initRender, renderConfigFromEnv, serviceRenderer, startRenderWorker, watchRenderQueue } from './render';
import './render/gamePack';
import { initPartsPack, packConfigFromEnv, partsJobHandlers, type PackDeps } from './render/partsPack';
import { backfillShareAudio, shareAudioHandlers } from './render/shareAudio';
import { backfillShareVideo } from './render/shareVideo';
import { shareCardPng } from './shares/card';

// Local mode: the API key is set in the app's Settings and kept in the Keychain; an env key is never
// used. Hosted mode: the company key comes from ANTHROPIC_API_KEY. Either way the env copy is removed
// here (after reading the mode config) so nothing this process spawns (incl. the song sandbox) can see it.
let modeConfig: ModeConfig;
try {
  modeConfig = loadModeConfig();
} catch (e) {
  if (!(e instanceof ModeConfigError)) throw e;
  log.error(e.message);
  process.exit(1);
}
const hostedConfig = modeConfig.mode === 'hosted' ? modeConfig : null;
if (hostedConfig) {
  const billingAt = hostedConfig.billing.apiUrl ? 'a fake Polar (POLAR_API_URL)' : `Polar ${hostedConfig.billing.server}`;
  (hostedConfig.billing.server === 'sandbox' ? log.warn : log.info)(`hosted mode: billing goes to ${billingAt}`, { publicUrl: hostedConfig.publicUrl });
}
// the backup model answers when Claude refuses for a limit; BACKUP_AI_KEY is read, then removed
const backup = backupFromEnv();
const backupReach = backup ? backupReachability(backup, {
  onChange: (ok) => (ok ? log.info : log.warn)(`assistant backup ${backup.model}: ${ok ? 'reachable, answers when Claude is at a limit' : 'not reachable from this server, off until it is'}`),
}) : null;
// not awaited: the server starts at once; the backup is off until the first check says it answers
void backupReach?.probe().then((ok) => { if (!ok) log.warn(`assistant backup ${backup!.model}: not reachable from this server, off until it is (checked every 10 minutes)`); });
scrubEnvCredentials();
// the render worker's address and key (render/index.ts; deploy/docker-compose.yml render-<colour>): read once,
// the key then out of the environment
const renderService = { url: process.env.RENDER_SERVICE_URL?.trim() || 'http://127.0.0.1:8793', key: process.env.RENDER_KEY?.trim() ?? '' };
delete process.env.RENDER_KEY;

// errors: logged, sent to SENTRY_DSN when set, and a crash or stray rejection sends an alert email (alerts.ts)
await initErrorReporting();
installProcessHandlers(alertSender());

// the operator hears when the backup takes over (at most once an hour): Claude is at a limit
let lastBackupAlert = 0;
function onBackup(e: unknown) {
  log.warn('Claude is at a limit: the backup model answers', { err: e });
  if (Date.now() - lastBackupAlert < 3_600_000) return;
  lastBackupAlert = Date.now();
  void alertSender()(`Shawarma: Claude refused for a limit (${(e as Error).message.slice(0, 160)}); the backup model ${backup?.model} is answering.`).catch(() => {});
}

const fakeAi = Boolean(process.env.SHAWARMA_FAKE_AI);
/** The fake daily track turns so far (e2e): each turn writes the next of its tracks. */
let dailyTurn = 0;
/** The fake library and loop turns so far (e2e). */
let libraryTurn = 0;
let loopTurn = 0;
const fake = () => {
  const normal = fakeClient([
    // the second edit only applies to songs with "hh*8" (e2e: a proposal with two separate changes)
    { tools: [{ name: 'propose_edit', input: { find: 'sd', replace: 'sd cp', reason: 'add a clap' } }, { name: 'propose_edit', input: { find: 'hh*8', replace: 'hh*16', reason: 'busier hats' } }] },
    { tools: [{ name: 'check_code', input: {} }] },
    { text: 'Added a clap after the snare.' },
  ]);
  // a message containing "e2e:hang" streams a few words, then waits until the reply is stopped (e2e: Stop)
  const hang = fakeClient([{ text: 'Working on a longer groove', fail: 'hang' }]);
  // "e2e:fail" breaks before a word is written (e2e: a first reply that fails leaves no empty track behind)
  const failing = fakeClient([{ fail: 'error', delayMs: 600 }]);
  // "e2e:slow" takes a step (a check) after 2.5 s, then answers: time to add a message mid-reply (e2e: the queue)
  const slow = fakeClient([{ tools: [{ name: 'check_code', input: {} }], delayMs: 2500 }, { text: 'Done, and I read what you added.' }]);
  // "e2e:listen" listens to the first 4 seconds (the browser renders and measures them; the chat gets the picture)
  const listening = fakeClient([{ tools: [{ name: 'request_audio_analysis', input: { from_sec: 0, to_sec: 4 } }] }, { text: 'Listened. Want me to change anything?' }]);
  // "e2e:write" makes one edit, then waits until stopped (e2e: the editor shows the reply while it is written)
  const writing = fakeClient([{ tools: [{ name: 'propose_edit', input: { find: 'sd', replace: 'sd cp', reason: 'add a clap' } }] }, { text: 'Now the hats', fail: 'hang' }]);
  // "e2e:parts" changes the drums, swaps the bass for a lead and adds an outro (e2e: the player draws the proposal)
  const parts = fakeClient([
    { tools: [
      { name: 'propose_edit', input: { find: 'bd sd', replace: 'bd sd cp', reason: 'a clap' } },
      { name: 'propose_edit', input: { find: 'const bass = note("c2 g2").s("sawtooth").gain(.2)', replace: 'const lead = note("g4 a4").s("triangle").gain(.2)', reason: 'a lead instead of the bass' } },
      { name: 'propose_edit', input: { find: '[2, stack(drums, bass)],    // groove', replace: '[2, stack(drums, lead)],    // groove\n  [2, lead],                  // outro', reason: 'an outro' } },
    ] },
    { text: 'Swapped the bass for a lead and added an outro.' },
  ]);
  // "e2e:beat" doubles the hats of the Simple beat starter (e2e: a new song's first change is kept by itself)
  const beat = fakeClient([
    { tools: [{ name: 'propose_edit', input: { find: '[~ hh]*4', replace: '[~ hh]*8', reason: 'busier hats' } }] },
    { text: 'Doubled the hats.' },
  ]);
  // the first screen's idea "Oud and hand drums" (e2e: an idea tap makes a new track from the Simple beat; 2.5 s to
  // answer, so the wait with its words and clock is on screen)
  const idea = fakeClient([
    { tools: [{ name: 'propose_edit', input: { find: '[~ hh]*4', replace: '[~ hh]*8', reason: 'hand drums' } }] },
    { text: 'Here is your track.', delayMs: 2500 },
  ]);
  // this week's idea ("This week: a beat for rain", and its Arabic twin; e2e: the week's chip makes a new track from
  // the Simple beat, as an idea of the first screen does)
  const weekIdea = fakeClient([
    { tools: [{ name: 'propose_edit', input: { find: '[~ hh]*4', replace: '[~ hh]*8', reason: 'this week\'s idea' } }] },
    { text: 'Here is your track for this week’s idea. Tell me what to change.', delayMs: 1500 },
  ]);
  // "A track for someone": the sentence its answers make ("A proud graduation track for a friend, led by …", «… يقوده
  // …»; e2e: the card's request makes a new track from the Simple beat, as an idea's tap does)
  const someone = fakeClient([
    { tools: [{ name: 'propose_edit', input: { find: '[~ hh]*4', replace: '[~ hh]*8', reason: 'a track for someone' } }] },
    { text: 'Here is the track. Tell me what to change.', delayMs: 1500 },
  ]);
  // "e2e:room" adds reverb to the Simple beat (e2e: the next change on that song asks as usual). Read from the
  // request itself, as "e2e:beat" is: the notes before it can quote an earlier request (what was done with past
  // proposals, what the person's other tracks taught)
  const roomOn = (gain: string) => fakeClient([
    { tools: [{ name: 'propose_edit', input: { find: gain, replace: `${gain}.room(.3)`, reason: 'some room' } }] },
    { text: 'Added some room.' },
  ]);
  const room = roomOn('.gain(.8)'), roomNew = roomOn('[~ hh]*4")');   // (a new track's kick is lowered: shared/lowLevel.ts)
  // the phone app's "Faster" chip (e2e: a chip asks, the change plays, Keep and Undo): the try song's tempo up; the
  // second edit only applies to the House groove of /learn/examples (31)
  const faster = fakeClient([
    { tools: [{ name: 'propose_edit', input: { find: 'setcpm(30)', replace: 'setcpm(40)', reason: 'faster' } }, { name: 'propose_edit', input: { find: 'setcpm(31)', replace: 'setcpm(36)', reason: 'faster' } }] },
    { text: 'Made it faster.' },
  ]);
  // "e2e:away" makes the usual edits (the second only on songs with "hh*8"), then takes 4 s to answer: time for the page to go away mid-reply (e2e: the reply is
  // finished on the server and picked up on return)
  const away = fakeClient([
    { tools: [{ name: 'propose_edit', input: { find: 'sd', replace: 'sd cp', reason: 'add a clap' } }, { name: 'propose_edit', input: { find: 'hh*8', replace: 'hh*16', reason: 'busier hats' } }] },
    { text: 'Added a clap after the snare.', delayMs: 4000 },
  ]);
  // Arabic mode: "e2e:maqam-in" turns the Simple beat into the maqsum on darbuka under an oud line in Bayati (the
  // quarter tone as a number); "e2e:maqam-out" the same with E and B natural, two notes outside the maqam (e2e: the
  // card's check line both ways)
  const maqam = (notes: string, said: string) => fakeClient([
    { tools: [{ name: 'propose_edit', input: { find: 's("bd*4, [~ hh]*4").gain(.8)', replace: `stack(s("darbuka_doum darbuka_tek ~ darbuka_tek darbuka_doum ~ darbuka_tek ~"), note("${notes}").s("oud"))`, reason: 'an oud line' } }] },
    { text: said, delayMs: 800 },
  ]);
  const maqamIn = maqam('50 51.5 53 55 57 58 60 62', 'Here is your track. It stays in maqam Bayati, on the maqsum rhythm, with the oud in front.');
  const maqamOut = maqam('50 52 53 55 57 59 60 62', 'Here is your track, with the oud in front.');
  // the card's "Fix them" (its words start "Move the notes outside maqam"): the two notes moved onto Bayati's own
  const maqamFix = fakeClient([
    { tools: [{ name: 'propose_edit', input: { find: '50 52 53 55 57 59 60 62', replace: '50 51.5 53 55 57 58 60 62', reason: 'notes back inside the maqam' } }] },
    { text: 'Moved the two notes onto the maqam.', delayMs: 500 },
  ]);
  // album palettes (projects/palette.ts): the roles every e2e album gets, from sounds that play everywhere
  const palette = fakeClient([{ tools: [{ name: 'palette', input: { roles: [
    { name: 'Drum kit', kind: 'kit', picks: [{ name: '808', label: 'Classic 808' }, { name: '909', label: 'Punchy 909' }] },
    { name: 'Percussion', kind: 'kit', picks: [{ name: 'darbuka', label: 'Darbuka' }, { name: 'riq', label: 'Riq' }] },
    { name: 'Bass', kind: 'sound', picks: [{ name: 'sawtooth', label: 'Raw saw bass' }, { name: 'square', label: 'Hollow square' }, { name: 'triangle', label: 'Soft triangle' }] },
  ] } }] }]);
  // a song before signing up (demo/tryRoutes.ts): written from nothing in one edit
  const firstSong = fakeClient([
    { tools: [{ name: 'propose_edit', input: { from: 0, to: 0, replace: 'setcpm(30)\n\ns("bd*4, [~ hh]*4").gain(.8)\nnote("c3 eb3 g3 bb3").s("triangle").gain(.4)\n', reason: 'a first track' } }] },
    { text: 'Here is your track.' },
  ]);
  // a song an agent asked for through the API (agentApi/service.ts MAKE_PREFACE): written from nothing, then checked; the
  // 808 kit and a synth only, so the e2e's render worker (with no sound packs) can play it
  const apiSong = fakeClient([
    { tools: [{ name: 'propose_edit', input: { from: 0, to: 0, replace: 'setcpm(30)\n\ns("bd*4, [~ hh]*4").bank("808").gain(.8)\nnote("c3 eb3 g3 bb3").s("triangle").gain(.4)\n', reason: 'a first track' } }, { name: 'check_code', input: {} }] },
    { text: 'Made a calm groove.' },
  ]);
  // the daily track machine (daily/machine.ts DAILY_PREFACE): written from nothing, in sections. Three different tracks,
  // one after another, so the machine's near-duplicate rule keeps them all (e2e-hosted/dailyTrack.spec.ts); the 808 kit
  // and synths only, so the e2e's render worker (with no sound packs) plays them
  // They pass the machines' own checks (daily/machine.ts): a balanced mix, and only D and G, which every maqam the
  // requests name holds (never Saba), so an Arabic request's track passes the note check too
  const dailyCodes = [
    'setcpm(28)\n\nconst drums = s("bd ~ sd ~, [~ hh]*4").bank("808").gain(.35)\nconst lead = note("d4 d5 g4 d5").s("sawtooth").lpf(3000).gain(.4)\nconst bass = note("d3 ~ g3 ~").s("sawtooth").lpf(900).gain(.2)\n\narrange(\n  [4, stack(lead, bass)],          // intro\n  [8, stack(drums, lead, bass)],   // market\n  [4, lead],                       // end\n)\n',
    'setcpm(22)\n\nconst pad = note("<d4 g4>").s("sawtooth").lpf(2500).gain(.3)\nconst bell = note("d5 ~ g5 ~").s("triangle").gain(.4)\nconst kick = s("bd*2").bank("808").gain(.25)\n\narrange(\n  [4, pad],                     // intro\n  [8, stack(pad, bell, kick)],  // bells\n  [4, bell],                    // end\n)\n',
    'setcpm(34)\n\nconst beat = s("bd*2, ~ cp, hh*8").bank("808").gain(.3)\nconst arp = note("d4 g4 d5 g5").s("square").lpf(2500).gain(.35)\nconst sub = note("d3 ~ g3 ~").s("triangle").gain(.25)\n\narrange(\n  [2, stack(beat, arp)],        // intro\n  [8, stack(beat, arp, sub)],   // run\n  [4, stack(arp, sub)],         // end\n)\n',
  ];
  const daily = () => {
    const code = dailyCodes[dailyTurn++ % dailyCodes.length];
    return fakeClient([
      { tools: [{ name: 'propose_edit', input: { from: 0, to: 0, replace: code, reason: 'the daily track' } }] },
      { text: 'Here is the daily track.' },
    ]);
  };
  // the library machine (library/machine.ts LIBRARY_PREFACE): four different tracks in sections, one after another, so
  // a page fills (e2e-hosted/libraryPages.spec.ts); the 808 kit and synths only (the e2e's render worker has no packs)
  const libraryCodes = [
    'setcpm(25)\n\nconst kick = s("bd ~ ~ bd, ~ cp").bank("808").gain(.15)\nconst lute = note("d5 g4 d4 g4").s("sawtooth").decay(.3).sustain(0).gain(.6)\nconst low = note("d3 ~ g3 ~").s("square").lpf(1200).gain(.15)\n\narrange(\n  [4, stack(lute, low)],           // walk in\n  [8, stack(kick, lute, low)],     // dance\n  [4, lute],                       // end\n)\n',
    'setcpm(21)\n\nconst air = note("<g4 d4>").s("sawtooth").lpf(2200).gain(.25)\nconst reed = note("g4 ~ d5 ~ g5 ~ d5 ~").s("square").lpf(3000).attack(.1).gain(.25)\n\narrange(\n  [4, air],                 // intro\n  [8, stack(air, reed)],    // dinner\n  [4, reed],                // end\n)\n',
    'setcpm(28)\n\nconst hands = s("[bd ~ bd ~] [~ sd]*2, hh*8").bank("808").gain(.25)\nconst hook = note("d5 g5 d5 g4 d5 d4 g4 ~").s("square").lpf(2600).gain(.35)\nconst bounce = note("d3 d3 g3 d3").s("triangle").gain(.25)\n\narrange(\n  [2, stack(hands, hook)],          // start\n  [8, stack(hands, hook, bounce)],  // floor\n  [4, stack(hook, bounce)],         // end\n)\n',
    'setcpm(20)\n\nconst shimmer = note("d5 ~ g5 ~ d4 ~ ~ ~").s("square").lpf(3000).delay(.4).gain(.3)\nconst bed = note("<d4 g3>").s("sawtooth").lpf(1500).gain(.15)\nconst tap = s("~ rim ~ rim").bank("808").gain(.3)\n\narrange(\n  [4, stack(shimmer, bed)],       // look back\n  [6, stack(shimmer, bed, tap)],  // last look\n  [4, shimmer],                   // fade\n)\n',
  ];
  // the loop pack machine (library/machine.ts LOOP_PREFACE): eight different loops with no arrange(), each repeating
  // every four cycles, so a month's pack fills and every seam joins
  const loopCodes = [
    'setcpm(24)\ns("bd ~ sd ~, hh*8").bank("808").gain(.6)\n',
    'setcpm(24)\nnote("<d2 a1 f2 c2>").s("sine").gain(.5)\n',
    'setcpm(24)\nnote("d4 f4 a4 g4 f4 e4 d4 ~").s("triangle").decay(.2).sustain(0).gain(.35)\n',
    'setcpm(24)\nnote("<[d3,f3,a3] [bb2,d3,f3] [c3,e3,g3] [a2,c3,e3]>").s("sawtooth").lpf(800).gain(.15)\n',
    'setcpm(24)\ns("[bd bd] ~ cp ~, ~ rim ~ rim").bank("808").gain(.55)\n',
    'setcpm(24)\nstack(s("bd*2").bank("909").gain(.5), note("d1 ~ d1 f1").s("square").lpf(300).gain(.3))\n',
    'setcpm(24)\nnote("a5 ~ ~ e5 ~ ~ d6 ~").s("sine").release(.4).gain(.25)\n',
    'setcpm(24)\nstack(s("bd ~ sd ~").bank("808").gain(.5), note("<d2 f2>").s("triangle").gain(.4), note("d5 a4").s("square").lpf(1500).gain(.12))\n',
  ];
  const scripted = (codes: string[], turn: () => number, reason: string) => () => fakeClient([
    { tools: [{ name: 'propose_edit', input: { from: 0, to: 0, replace: codes[turn() % codes.length], reason } }] },
    { text: 'Here it is.' },
  ]);
  const library = scripted(libraryCodes, () => libraryTurn++, 'a library track');
  const loop = scripted(loopCodes, () => loopTurn++, 'a loop');
  let libraryScript: ReturnType<typeof fakeClient> | null = null;
  let loopScript: ReturnType<typeof fakeClient> | null = null;
  // a fake client is made for each turn (`client` below): the turn's rounds all use the script it started with
  let dailyScript: ReturnType<typeof fakeClient> | null = null;
  // first sound fast (e2e/fastSound.spec.ts), on the Simple beat. "e2e:steps": a reply whose edits arrive one by one
  // (a snare after 2.5 s, a bass 4 s later), then a check and the words: each part plays before the reply ends
  const stepSnare = { name: 'propose_edit', input: { find: 'bd*4', replace: 'bd*4, ~ sd', reason: 'drums with a snare' } };
  const stepBass = { name: 'propose_edit', input: { find: 's("bd*4, ~ sd, [~ hh]*4").gain(.8)', replace: 'stack(s("bd*4, ~ sd, [~ hh]*4").gain(.8), note("c2 g2").s("sawtooth").gain(.3))', reason: 'a low bass' } };
  const steps = fakeClient([
    { delayMs: 2500, blockGapMs: 4000, tools: [stepSnare, stepBass] },
    { tools: [{ name: 'check_code', input: {} }] },
    { text: 'Here is your track: drums with a snare and a low bass.', delayMs: 1500 },
  ]);
  // "e2e:stepbreak": the first edit is written (and plays), then the reply breaks before its round ends: nothing is handed over
  const stepBreak = fakeClient([{ delayMs: 2500, blockGapMs: 4000, breakAfterBlocks: 1, tools: [stepSnare, stepBass] }]);
  // "e2e:stepfail": the first edit is made and plays, then the reply fails: that edit is still handed over and kept
  const stepFail = fakeClient([{ delayMs: 2500, tools: [stepSnare] }, { fail: 'error', delayMs: 2500 }]);
  // a request that names a band ("something like the Copper Owls": an invented one): the track's change and, in the
  // SAME step, the feel it aims for (ai/feel.ts). The script puts the name in one line, as a model might: the server
  // takes it out (e2e: the feel card, in the chat from the Simple beat and on the home page from nothing)
  const feelLines = { tempo: '100 to 110 BPM, steady', groove: 'a kick on every beat, light shakers, like the Copper Owls', key: 'minor, a little dark', sounds: 'warm bass, bright plucks, soft pads', mood: 'calm, but it moves' };
  const feel = fakeClient([
    { tools: [{ name: 'propose_edit', input: { find: '[~ hh]*4', replace: '[~ hh]*8', reason: 'a steady night groove' } }, { name: 'describe_feel', input: feelLines }] },
    { text: 'A steady groove for the road, with a new melody.' },
  ]);
  const feelSong = fakeClient([
    { tools: [{ name: 'propose_edit', input: { from: 0, to: 0, replace: 'setcpm(30)\n\ns("bd*4, [~ hh]*4").gain(.8)\nnote("c3 eb3 g3 bb3").s("triangle").gain(.4)\n', reason: 'a first track' } }, { name: 'describe_feel', input: feelLines }] },
    { text: 'Here is your track.' },
  ]);
  const asksPalette = (params: { tools?: { name?: string }[] }) => (params.tools ?? []).some((t) => t.name === 'palette');
  const asks = (params: { messages?: unknown[] }, word: string) => JSON.stringify(params.messages?.[0] ?? '').includes(word);
  const asksHang = (params: { messages?: unknown[] }) => JSON.stringify(params.messages?.[params.messages.length - 1] ?? '').includes('e2e:hang');
  // this turn's request (the agent's first message of the turn holds "REQUEST:"), so a later step of the same
  // reply (tool results, a message added mid-reply) keeps the same script
  const thisTurn = (params: { messages?: { role?: string; content?: unknown }[] }) => JSON.stringify([...(params.messages ?? [])].reverse()
    .find((m) => m.role === 'user' && JSON.stringify(m.content ?? '').includes('REQUEST:')) ?? '');
  const listens = (params: { messages?: { role?: string; content?: unknown }[] }) => thisTurn(params).includes('e2e:listen');
  // the request itself, without the notes before it: a note can quote an earlier request of the person's ("asked
  // "add a clap e2e:write""), which must not pick that request's script again
  const request = (params: { messages?: { role?: string; content?: unknown }[] }) => thisTurn(params).split('REQUEST:').pop() ?? '';
  const dailyFor = (_params: unknown) => (dailyScript ??= daily());
  // a board request (the app's intent or /board: the scene-board note is in the turn) writes the set of five scenes; on
  // a set, "Boss" changes only that scene (ai/fakeBoard.ts; e2e: the game-night board). One script per reply.
  let board: ReturnType<typeof fakeClient> | null | undefined;
  const turnWords = (params: { messages?: { role?: string; content?: unknown }[] }) => {
    const m = [...(params.messages ?? [])].reverse().find((x) => x.role === 'user' && JSON.stringify(x.content ?? '').includes('REQUEST:'));
    const c = m?.content;
    return typeof c === 'string' ? c : Array.isArray(c) ? c.map((x: { text?: unknown }) => (typeof x?.text === 'string' ? x.text : '')).join('') : '';
  };
  const boardFor = (params: { messages?: { role?: string; content?: unknown }[] }) => {
    if (board === undefined) { const script = fakeBoardScript(turnWords(params), turnWords(params).split('REQUEST:').pop() ?? ''); board = script ? fakeClient(script) : null; }
    return board;
  };
  return { calls: normal.calls, stream: (params: any, opts?: { signal?: AbortSignal }) => (asksPalette(params) ? palette : asks(params, "Shawarma's daily track") ? dailyFor(params) : asks(params, "Shawarma's library track") ? (libraryScript ??= library()) : asks(params, "Shawarma's monthly loop pack") ? (loopScript ??= loop()) : boardFor(params) ? boardFor(params)! : thisTurn(params).includes("through Shawarma's API") ? apiSong : asks(params, 'trying Shawarma for the first time') ? (request(params).includes('Copper Owls') ? feelSong : firstSong) : asksHang(params) ? hang : request(params).includes('e2e:write') ? writing : request(params).includes('e2e:stepbreak') ? stepBreak : request(params).includes('e2e:stepfail') ? stepFail : request(params).includes('e2e:steps') ? steps : listens(params) ? listening : request(params).includes('e2e:away') ? away : request(params).includes('e2e:fail') ? failing : request(params).includes('e2e:slow') ? slow : request(params).includes('e2e:parts') ? parts : request(params).includes('e2e:room') ? (thisTurn(params).includes('.gain(.8)') ? room : roomNew) : request(params).includes('e2e:maqam-in') ? maqamIn : request(params).includes('e2e:maqam-out') ? maqamOut : /Move the notes outside maqam|انقل النوتات اللي برا مقام/.test(request(params)) ? maqamFix : request(params).includes('e2e:beat') ? beat : request(params).includes('Copper Owls') ? feel : request(params).includes('Oud and hand drums') ? idea : /(?:This week|هالأسبوع): /.test(request(params)) ? weekIdea : /track for (?:a friend|my [a-z]+), led by |لحن [^\n]*، يقوده /.test(request(params)) ? someone : thisTurn(params).includes('Make it faster') ? faster : normal).stream(params, opts) };
};

// the database: migrated at startup; a clear message when it is not running
const db = createDb();
try {
  const applied = await migrate(db);
  if (applied.length) log.info('database migrated', { migrations: applied.join(', ') });
} catch (e) {
  const err = e as NodeJS.ErrnoException & { errors?: { code?: string }[] };
  const codes = [err.code, ...(err.errors ?? []).map((x) => x.code)];
  const down = codes.some((c) => c === 'ECONNREFUSED' || c === 'ENOTFOUND' || c === 'ECONNRESET' || c === 'ETIMEDOUT' || c === '57P03');
  const where = process.env.DATABASE_URL ? 'the database in DATABASE_URL' : DEFAULT_DATABASE_URL.replace(/\/\/[^@]*@/, '//');
  log.error(down
    ? `Could not reach ${where}. Start the local database with \`pnpm db:up\` (Docker Desktop must be running).`
    : `Could not prepare the database: ${err.message}`);
  await db.end().catch(() => {});
  process.exit(1);
}

// the admin's Settings (appSettings/): read once now, then kept fresh in the background; every switch and limit is the
// saved value, else its environment variable, else its default
appSettings.attach(db);
await appSettings.refresh().catch((e) => log.warn('could not read the settings: the environment and the defaults hold until they can be read', { err: e }));

// every server error is also kept in the database.
setErrorSink(serverErrorSink(db));

const files = new LocalFileStore(FILES_ROOT);
const store = new ProjectStore(db, files, hostedConfig ? { maxVersions: LIMITS.versionsPerProject } : {});

// export uploads and half-written export files (a crash mid-conversion) older than an hour are removed
await sweepUploads(UPLOADS_DIR).catch((e) => log.warn('could not sweep old export uploads', { err: e }));
await sweepAllExportLeftovers(FILES_ROOT).catch((e) => log.warn('could not sweep old export leftovers', { err: e }));

// production (`pnpm start` sets SHAWARMA_SERVE_APP=1): serve the built app (`pnpm build`) from this server too
const appDist = path.resolve(process.env.SHAWARMA_APP_DIST ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '../../studio/app/dist'));
const serveApp = process.env.SHAWARMA_SERVE_APP === '1';
if (serveApp && !(existsSync(path.join(appDist, 'index.html')) && existsSync(path.join(appDist, 'runtime.html')))) {
  log.error(`no built app in ${appDist}: run \`pnpm build\` first`);
  process.exit(1);
}
// hosted: this build's assets join the archive old pages still load from (http/assetArchive.ts)
const assetArchive = serveApp && hostedConfig ? path.join(CACHE_DIR, 'asset-archive') : undefined;
if (assetArchive) {
  await archiveAssets(appDist, assetArchive).then((r) => log.info('asset archive', r))
    .catch((e) => log.warn('could not archive this build\'s assets', { err: e }));
}

// hosted: paid orders go to Umami's Revenue report, to the site the built app counts in (billing/revenue.ts)
const umami = serveApp && hostedConfig ? umamiFromHtml(readFileSync(path.join(appDist, 'index.html'), 'utf8'), hostedConfig.publicUrl) : null;
// riyal prices (billing/localPrice.ts): only with the switch on; who is in Saudi Arabia comes from the bundled list
const sar = sarAvailable();
if (sar.why) log.warn(sar.why);
if (sar.on) log.info('riyal prices on', { saRangesDate: SA_RANGES_META.endDate, ipv4Ranges: SA_RANGES_META.v4Ranges, ipv6Ranges: SA_RANGES_META.v6Ranges, trustProxy: process.env.TRUST_PROXY === '1' });
const revenue = umami ? umamiRevenueSink(umami) : undefined;

const settings = new SettingsFile(path.join(CACHE_DIR, 'settings.json'));
const saved = await settings.read();

// local mode: one owner, signed in on every request
const email = ownerEmail();
// IndexNow (http/aiFiles.ts): off unless SHAWARMA_INDEXNOW_KEY is set; then its key file is served, and a minute
// after the start the pages whose sitemap lastmod changed are sent once
const indexNow = indexNowKey(process.env.SHAWARMA_INDEXNOW_KEY);
if (process.env.SHAWARMA_INDEXNOW_KEY?.trim() && !indexNow) log.warn('SHAWARMA_INDEXNOW_KEY is not 8 to 128 letters, digits or dashes: IndexNow is off');
// Google Connected Console's domain proof: off unless its tokens are set
const googleTokens = googleConnectedAppsTokens(process.env.SHAWARMA_GOOGLE_CONNECTED_APPS_TOKENS);
if (process.env.SHAWARMA_GOOGLE_CONNECTED_APPS_TOKENS?.trim() && !googleTokens) log.warn('SHAWARMA_GOOGLE_CONNECTED_APPS_TOKENS is not a list of console tokens: the Google domain proof is off');
const owner = hostedConfig ? null : await ensureUser(db, email);

// example search: the local embedding model when its files are present, else words only; Strudel's
// reference comes from the check service
const searchSetup: SearchSetup = { embedder: localEmbedderIfPresent() };

// hosted: Polar (the real API, or the local fake one through POLAR_API_URL)
const polar = hostedConfig ? polarFromEnv(hostedConfig.billing) : null;

if (hostedConfig && serveApp && !selfHostedPacksUrl(process.env.SHAWARMA_PACKS_URL)) {
  console.warn('SHAWARMA_PACKS_URL is not set: the app loads its sound packs from Strudel\'s CDN (docs/SELF-HOSTING.md, self-hosted sound packs)');
}

// email (RESEND_API_KEY; off without it): sign-in codes now, the rest through the jobs queue below
const mailer = hostedConfig ? mailerFromEnv(db, hostedConfig.publicUrl) : null;

// message threads (ai/threads.ts): a chat's rounds send only the new messages; the thread wraps Claude only,
// inside the backup, which always gets the full conversation. AI_THREADS=off sends every round in full again.
const threadsOn = process.env.AI_THREADS !== 'off';
const threadMemory = new ThreadMemory();
const claudeFor = (key: string, opts?: ClientOptions) => {
  const claude = streamClientFor(key);
  if (!threadsOn || !opts?.thread) return claude;
  return withThreads(claude, { memory: threadMemory, key: opts.thread.key, log: (l) => log.info('ai round', { ...l }) });
};

const app = createApp({
  // the daily track machine's render and loudness checks (daily/machine.ts), on the render worker
  ...(renderService.key ? { render: serviceRenderer(renderService.url, renderService.key) } : {}),
  db,
  files,
  store,
  // hosted mode limits spend with plan allowances and the global cap instead of the local daily cap
  ledger: new UsageLedger(db, hostedConfig ? Infinity : saved.dailyCapUsd ?? setting('dailyCapUsd')),
  ...(hostedConfig ? {} : { auth: localOwner(db, email) }),
  // fake mode builds a fresh script per chat request so multiple messages work; real mode builds a
  // client from the stored key per request so a key change applies immediately
  client: fakeAi ? () => fake() : backup ? (key: string, opts?: ClientOptions) => withBackup(claudeFor(key, opts), backupStreamClient(backup), backup.model, onBackup, () => backupReach?.ok() ?? false) : claudeFor,
  // fake runs (tests, e2e) keep any key in memory and never touch the real Keychain; hosted mode uses
  // the company key, held in memory only
  keys: hostedConfig ? new MemoryKeyStore(hostedConfig.anthropicKey ?? undefined) : fakeAi ? new MemoryKeyStore() : defaultKeyStore(),
  verifyKey: (key) => verifyAnthropicKey(key),
  fakeAi,
  // the model per chat request (ai/router.ts); AI_ROUTING=off sends everything to Opus again
  routing: !fakeAi && process.env.AI_ROUTING !== 'off',
  settings,
  appPorts: APP_PORTS,
  serverPort: PORT,
  ...(serveApp ? { appDist, assetArchive } : {}),
  indexNowKey: indexNow,
  googleConnectedAppsTokens: googleTokens,
  search: searchSetup,
  // the render worker is not on this branch: SHAWARMA_FAKE_RENDER=1 (e2e) answers every export at once
  ...(hostedConfig && process.env.SHAWARMA_FAKE_RENDER === '1' ? { agentApi: { render: fakeRender(hostedConfig.publicUrl) } } : {}),
  ...(hostedConfig && polar ? {
    hosted: {
      publicUrl: hostedConfig.publicUrl,
      sessionSecret: hostedConfig.sessionSecret,
      secureCookies: hostedConfig.secureCookies,
      google: hostedConfig.google,
      polar,
      webhookSecret: hostedConfig.billing.webhookSecret,
      products: hostedConfig.billing.products,
      ...(mailer ? { mailer } : {}),
      globalCapUsd: resolveGlobalDailyCap(),
      trialCapUsd: resolveTrialDailyCap(),
      tasteCapUsd: resolveFreeTasteDailyCap(),
      ...(revenue ? { revenue } : {}),
      // dev (Vite in front): the runtime fetches samples from this server directly; production: PUBLIC_URL
      samplesOrigin: process.env.SHAWARMA_SAMPLES_ORIGIN?.trim() || (serveApp ? hostedConfig.publicUrl : `http://127.0.0.1:${PORT}`),
      ...(selfHostedPacksUrl(process.env.SHAWARMA_PACKS_URL) ? { packsUrl: selfHostedPacksUrl(process.env.SHAWARMA_PACKS_URL)! } : {}),
    },
  } : {}),
});

// background jobs
const jobHandlers: JobHandlers = { ...searchJobHandlers(db, searchSetup.embedder) };
// the machines (daily track, library, loop pack): their switches as they stand now (Admin, Settings). Their own worker
// (one run at a time, each with its time budget and a lock far longer than it, machines/jobs.ts) starts the first time
// one is on, so a long run never holds up the emails or push, and with every switch off there is no worker at all
const machines = hostedConfig ? liveMachines({ daily: app.dailyTrack, library: app.library?.library, loop: app.library?.loops },
  (runs) => startWorker(db, { [MACHINES_JOB]: machinesRunHandler(runs) }, { lockTimeoutMs: MACHINE_LOCK_MS, pollMs: 5000 })) : null;
if (hostedConfig && polar) {
  // The recurring jobs (jobs/recurring.ts: daily, the email scan hourly) do not schedule themselves: the worker adds
  // each next run as it marks one done, and ensureRecurring (below) keeps one waiting per kind.
  // daily re-read of Polar's state for anyone whose period just ended (a missed webhook)
  jobHandlers[SYNC_PLAN_JOB] = createSyncPlanHandler({ db, polar, products: hostedConfig.billing.products });
  // old sessions and rate-limit windows
  jobHandlers.purge_auth = async () => {
    await purgeExpiredSessions(db);
    await purgeRateLimits(db);
    await purgeSignInCodes(db);
    await purgeLaptopLinks(db);
    await purgeVisitorSongs(db);
    await purgeBoards(db);
    await purgeErrors(db);
    await purgeAgentApi(db);
    await purgeMachineRuns(db);
    await purgeFreeDownloads(db);
  };
  // projects deleted more than 30 days ago (rows and files)
  jobHandlers[PURGE_TRASH_JOB] = async () => {
    const n = await purgeTrash(db, files);
    if (n) log.info('purged projects from the trash', { projects: n });
  };
  // Free's exported audio past PLANS.free.exportRetentionDays (projects stay)
  jobHandlers[EXPIRE_EXPORTS_JOB] = async () => {
    const n = await expireExports(db, store);
    if (n) log.info('deleted old exports on Free', { exports: n });
  };
  // email (RESEND_API_KEY; off without it): queued sends, and the hourly scan for trial-ending and
  // allowance emails
  jobHandlers[SEND_EMAIL_JOB] = sendEmailHandler(mailer!);
  if (app.trackMail) Object.assign(jobHandlers, app.trackMail.jobs);
  // (its own "next run" enqueue is a no-op: its run is still waiting while it runs, migration 036)
  // with the come-back mail machine (email/comeback.ts; off unless SHAWARMA_COMEBACK_MAIL=on)
  const hourly = operatorHourlyHandler(db, mailer!, undefined, app.comebackMail ? (o) => app.comebackMail!.run(o) : undefined,
    app.comebackMail ? (o) => app.comebackMail!.runTestEnd(o) : undefined,
    // the machines that are on: their runs are added, then run in their own worker (below)
    () => machines?.on() ?? []);
  // and the push messages that wait (push/service.ts: a friend's version told in the quiet hours, the free changes on Monday)
  jobHandlers[OPERATOR_HOURLY_JOB] = async (payload, ctx) => {
    await hourly(payload, ctx);
    // checkouts of "Take this track" never paid: removed after 30 days (billing/trackPurchase.ts)
    await purgeUnpaidTrackCheckouts(db).catch((e) => log.warn('track checkout purge failed', { err: e }));
    // one track a week by email (trackMail/), after the come-back run: who got a mail there gets none here
    if (app.trackMail) await app.trackMail.run({ signal: ctx?.signal }).catch((e) => log.warn('weekly track mail run failed', { err: e }));
    if (app.push) await app.push.runHourly().catch((e) => log.warn('push run failed', { err: e }));
  };
  log.info(app.push?.on ? 'push messages on' : 'push messages off (SHAWARMA_PUSH_PUBLIC_KEY / SHAWARMA_PUSH_PRIVATE_KEY unset, SHAWARMA_PUSH_WORKER=off, or the Settings switch off)');
  // (at start; each can change in Admin, Settings while the server runs)
  log.info(`come-back mail ${comebackConfig().on ? 'on' : 'off'}`);
  log.info(`daily track machine ${dailyConfig().on ? 'on' : 'off'}`);
  log.info(`library machine ${libraryConfig().on ? 'on' : 'off'}; loop pack machine ${loopConfig().on ? (app.library?.loops.held ? 'held off (no render worker)' : 'on') : 'off'}`);
  log.info(`weekly mail ${comebackConfig().on && weeklyConfig().on ? 'on' : 'off (it needs the come-back mail and the weekly mail, both on)'}`);
  log.info(process.env.SHAWARMA_DEV_MAIL_DIR?.trim() ? 'email to files (SHAWARMA_DEV_MAIL_DIR)' : mailer!.enabled ? 'email on (Resend)' : 'email off (RESEND_API_KEY unset)');
}
// one waiting run of each recurring job this server handles: now, and every hour (a run an older colour gave up on
// during a deploy is revived)
const recurringKinds = Object.keys(RECURRING_JOBS).filter((k) => k in jobHandlers);
await ensureRecurring(db, recurringKinds).catch((e) => log.warn('could not schedule the recurring jobs', { err: e }));
const recurringTimer = setInterval(() => {
  ensureRecurring(db, recurringKinds).catch((e) => log.warn('could not schedule the recurring jobs', { err: e }));
}, 60 * 60 * 1000);
recurringTimer.unref();
const stopJobs = startWorker(db, jobHandlers, { recurring: RECURRING_JOBS });
// the machines' worker now when one is on at start (else the first hourly scan that finds one on starts it)
machines?.on();
// the agent API's compositions (agentApi/service.ts) run in workers of their own, so a long one never holds up
// emails or indexing: AGENT_COMPOSE_WORKERS at a time (default 4; each person has at most one)
const agentWorkers = app.agentApi
  ? Array.from({ length: Math.max(1, Number(process.env.AGENT_COMPOSE_WORKERS) || 4) }, () => startWorker(db, app.agentApi!.jobHandlers))
  : [];

// server-side renders (render/index.ts): their own worker, one render at a time; PCM waits in CACHE_DIR/renders
const renderTmp = path.join(CACHE_DIR, 'renders');
// only old leftovers: another server on the same files may still be rendering into this folder
await sweepRenderTmp(renderTmp).catch(() => {});
const renderAlert = rateLimitedAlert(alertSender(), 30 * 60_000);
const renderSampleTokens = sampleTokens(hostedConfig?.sessionSecret ?? 'local-mode-has-no-sample-tokens', 30 * 60_000);
const renderDeps = {
  db, store, config: renderConfigFromEnv(), tmpDir: renderTmp,
  render: serviceRenderer(renderService.url, renderService.key),
  ...(hostedConfig ? { room: (o: string, replacing: number) => exportRoom(db, o, replacing), download: renderDownload(db) } : {}),
  alert: renderAlert,
  // hosted: a render may read its owner's uploaded samples, with a sample token that lives 30 minutes, from this
  // server as the worker reaches it (SHAWARMA_RENDER_SAMPLES_ORIGIN; compose: http://server-<colour>:8787)
  ...(hostedConfig ? {
    samples: {
      origin: process.env.SHAWARMA_RENDER_SAMPLES_ORIGIN?.trim() || `http://127.0.0.1:${PORT}`,
      host: new URL(hostedConfig.publicUrl).host,
      issue: (owner: string) => renderSampleTokens.issue(owner),
    },
  } : {}),
};
initRender(renderDeps);
// the parts pack and the game files (render/partsPack.ts, render/gamePack.ts): their runs share the render worker's turn; offered where a render worker is set up
const packDeps: PackDeps = {
  // (live: a day's number per person follows Admin, Settings)
  db, store, render: renderDeps.render, config: live(() => packConfigFromEnv(renderDeps.config)), tmpDir: renderTmp, available: Boolean(renderService.key),
  alert: renderAlert, termsUrl: `${(hostedConfig?.publicUrl ?? 'https://shawarma.example').replace(/\/+$/, '')}/terms`, packs: hostedConfig ? 'hosted' : 'all',
  ...(hostedConfig ? { allowed: (o: string, project: string) => partsPackLimit(db, o, new Date(), project), gameAllowed: (o: string, project: string) => gameFilesLimit(db, o, new Date(), project), certificate: (o) => issueCertificate(db, o), taken: (o: string, projectId: string) => takeFile(db, o, 'parts', { projectId }), room: renderDeps.room, samples: renderDeps.samples } : {}),
};
initPartsPack(packDeps);
// the embed player's MP3 of each shared track (render/shareAudio.ts): on the same worker's turn; the shares from before
// it get one render each (a share that has one for its version is skipped, so a restart queues nothing new)
const shareAudioDeps = { db, store, render: renderDeps.render, config: renderDeps.config, tmpDir: renderTmp, dir: path.join(CACHE_DIR, 'share-audio'), card: (key: string, s: Parameters<typeof shareCardPng>[2]) => shareCardPng(CACHE_DIR, key, s), alert: renderAlert, ...(renderDeps.samples ? { samples: renderDeps.samples } : {}) };
if (hostedConfig && renderService.key) {
  const n = await backfillShareAudio(db).catch((e) => { log.warn('share audio backfill', { err: e }); return 0; });
  if (n) log.info(`share audio: ${n} shared track(s) queued for the embed player`);
  await backfillShareVideo(db, shareAudioDeps.dir).then((v) => { if (v.queued || v.removed) log.info('share video', v); }, (e) => log.warn('share video backfill', { err: e }));
}
// the feed's MP3 of each daily track (feeds/audio.ts), on the same worker's turn
const feedAudioDeps = { db, render: renderDeps.render, config: renderDeps.config, tmpDir: renderTmp, dir: path.join(CACHE_DIR, 'feed-audio') };
const stopRenders = startRenderWorker(renderDeps, { ...partsJobHandlers(packDeps), ...shareAudioHandlers(shareAudioDeps), ...feedAudioHandlers(feedAudioDeps) });
// the feeds' sweep (feeds/sweep.ts): the feed's missing MP3s, and IndexNow for what the machines published or took down
if (hostedConfig && (renderService.key || indexNow)) {
  startSweep({
    ...(renderService.key ? { 'feed audio': () => syncFeedAudio(feedAudioDeps, new Date()) } : {}),
    ...(serveApp && indexNow ? { IndexNow: async () => { const r = await tellMachinePages({ db, publicUrl: hostedConfig.publicUrl, key: indexNow, stateFile: path.join(CACHE_DIR, 'indexnow-machines.json'), now: new Date() }); if (r.skipped !== 'nothing changed') log.info('IndexNow, machines\' pages', r); } } : {}),
  });
}
const stopRenderWatch = hostedConfig ? watchRenderQueue(db, renderAlert) : () => {};

// the check service prewarms its own sandbox
prewarm();
// loopback by default (this server runs code and spends API money on request); a hosted deployment
// behind a reverse proxy may set HOST
const hostname = process.env.HOST?.trim() || '127.0.0.1';
const server = serve({ fetch: app.fetch, port: PORT, hostname });
log.info(`shawarma server (${modeConfig.mode} mode${fakeAi ? ', fake AI' : ''}) on http://${hostname}:${PORT}, files in ${FILES_ROOT}`);
if (hostedConfig) log.info(`hosted: people sign in at ${hostedConfig.publicUrl} (identity provider ${hostedConfig.google.issuer}, Polar ${hostedConfig.billing.apiUrl ?? hostedConfig.billing.server})`);
if (serveApp) log.info(`app (built) on http://localhost:${PORT}`);
if (hostedConfig && serveApp && indexNow) {
  setTimeout(() => {
    pingIndexNow({ distDir: appDist, publicUrl: hostedConfig.publicUrl, key: indexNow, stateFile: path.join(CACHE_DIR, 'indexnow.json') })
      .then((r) => log.info('IndexNow', r), (e) => log.warn('IndexNow ping failed', { error: (e as Error).message }));
  }, 60_000).unref();
} else if (hostedConfig && serveApp) log.info('IndexNow off (SHAWARMA_INDEXNOW_KEY unset)');

// projects from the file-based version are not moved automatically: say how, once, while there are none
if (owner && !fakeAi && (await store.list(owner.id)).length === 0) {
  const old = (() => { try { return readdirSync(PROJECTS_ROOT, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).length; } catch { return 0; } })();
  if (old > 0) log.info(`${old} project folder(s) in ${PROJECTS_ROOT} are not in the database yet. Bring them in with: pnpm --filter @shawarma/server shawarma import "${PROJECTS_ROOT}" --user ${email}`);
}

// Graceful shutdown (docker stop sends SIGTERM, then SIGKILL after deploy/docker-compose.yml's
// stop_grace_period): stop accepting connections, stop running chats (their usage so far is recorded),
// give exports being converted up to SHUTDOWN_TIMEOUT_MS, then the job worker and the database pool.
// A second signal exits at once.
const SHUTDOWN_TIMEOUT_MS = Number(process.env.SHAWARMA_SHUTDOWN_TIMEOUT_MS) || 45_000;
let stopping = false;
const shutdown = async (signal: string) => {
  if (stopping) process.exit(1);
  stopping = true;
  console.log(`${signal}: shutting down`);
  const closed = new Promise<void>((r) => server.close(() => r()));
  (server as { closeIdleConnections?: () => void }).closeIdleConnections?.();
  // the agent workers take no new job; the running compositions go back to the queue for the next server
  const agentStopped = Promise.all(agentWorkers.map((stop) => stop().catch(() => {})));
  try {
    const { chats, exports } = await app.lifecycle.drain(SHUTDOWN_TIMEOUT_MS);
    if (chats || exports) console.log(`stopped ${chats} chat(s); waited for ${exports} export(s)`);
  } catch (e) {
    console.warn('shutdown:', (e as Error).message);
  }
  (server as { closeAllConnections?: () => void }).closeAllConnections?.();
  await Promise.race([closed, new Promise((r) => setTimeout(r, 2000).unref())]);
  // a render in hand stops and goes back to the queue: the next server starts it again
  stopRenderWatch();
  clearInterval(recurringTimer);
  await Promise.all([stopJobs().catch(() => {}), stopRenders().catch(() => {}), machines?.stop().catch(() => {})]);
  await Promise.race([agentStopped, new Promise((r) => setTimeout(r, 5000).unref())]);
  await db.end().catch(() => {});
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
