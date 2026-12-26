// Every screen and state, by name. `open(s)` brings a stage (stage.mjs) to it; `full` also saves the whole page.
// A screen that is not there at some size throws NotHere with the reason. Add a screen: add a line here.
import fs from 'node:fs';
import path from 'node:path';
import { ago, NotHere } from './stage.mjs';

const TRACK = `setcpm(96/4)
const drums = s("bd ~ sd ~, hh*8").gain(.7)
const bass = note("c2 ~ g1 ~").s("sawtooth").lpf(800).gain(.3)
const oud = note("<[c4 eb4 g4] [bb3 d4 f4]>").s("triangle").gain(.35)
arrange(
  [2, stack(bass)],              // intro
  [4, stack(drums, bass)],       // verse
  [4, stack(drums, bass, oud)],  // chorus
  [2, stack(bass, oud)],         // outro
)
`;
const BOARD = `setcpm(60)
const tavern = stack(s("bd ~ sd ~"), note("c3 e3 g3 e3").s("triangle").gain(.4))
const travel = stack(s("hh*4"), note("d4 f4 a4 f4").s("sine").gain(.4))
const fight = stack(s("bd*4, hh*8"), note("e2 e2 g2 e2").s("sawtooth").gain(.25))
const boss = stack(s("bd bd sd bd"), note("c2 c2 eb2 c2").s("square").gain(.2))
const rest = note("g3 ~ b3 ~").s("sine").gain(.3)
arrange(
  [4, tavern],   // scene: Tavern - warm, slow
  [4, travel],   // scene: Travel - light, walking
  [4, fight],    // scene: Fight - fast drums
  [4, boss],     // scene: Boss - dark, heavy
  [4, rest],     // scene: Rest - soft, quiet
)
`;
const BOARD_AR = [['Tavern - warm, slow', 'الخان - دافي وبطيء'], ['Travel - light, walking', 'السفر - خفيف'], ['Fight - fast drums', 'المعركة - طبول سريعة'], ['Boss - dark, heavy', 'الوحش - غامق وثقيل'], ['Rest - soft, quiet', 'الراحة - ناعم وهادي']].reduce((c, [en, ar]) => c.replace(en, ar), BOARD);
const QUIETER = TRACK.replace('.s("triangle").gain(.35)', '.s("triangle").gain(.2)').replace('s("bd ~ sd ~, hh*8")', 's("bd ~ [sd,cp] ~, hh*16")');
const W = {
  en: { track: 'Desert night drive', other: ['Rain on the roof', 'Tavern night'], ask: ['A steady beat with oud and deep bass for a long drive', 'Make the oud quieter and the drums busier'], reply: ['Here is your track: a steady groove with the oud on top. Tell me what to change.', 'Done. The oud sits lower now, and the drums have a clap and faster hats.'], sum: ['quieter oud', 'clap and faster hats'], album: 'Road trip' },
  ar: { track: 'مشوار البر', other: ['مطر على السطح', 'ليلة الخان'], ask: ['إيقاع ثابت بعود وباص عميق لمشوار طويل', 'خفّف العود وزيد الطبول'], reply: ['هذا لحنك: إيقاع ثابت والعود فوقه. قل لي وش تبغى تغيّر.', 'تم. العود صار أهدى، والطبول فيها كلاب وهاي هات أسرع.'], sum: ['العود أهدى', 'كلاب وهاي هات أسرع'], album: 'مشاوير' },
};
/** A track whose chat has one change, kept; or (`waiting`) a change that has just landed and can be undone. */
const chat = (lang, waiting) => {
  const w = W[lang];
  return [{ role: 'user', text: w.ask[0] }, { role: 'assistant', text: w.reply[0] }, { role: 'user', text: w.ask[1] }, { role: 'assistant', text: w.reply[1] },
    { role: 'proposal', id: 'shots-1', baseCode: TRACK, code: QUIETER, summary: w.sum, ...(waiting ? { lands: true } : {}) },
    ...(waiting ? [] : [{ role: 'decision', proposalId: 'shots-1', status: 'accepted', accepted: 2, total: 2 }])];
};
const three = (lang, last = {}) => [{ name: W[lang].other[0], code: TRACK }, { name: W[lang].other[1], code: TRACK }, { name: W[lang].track, code: TRACK, chat: chat(lang), ...last }];
/** The studio with an account's three tracks. */
const studio = async (s, o = {}) => { const a = await s.account({ tracks: three(s.lang, o.last), ...o.account }); await o.before?.(a); await s.studio(); return a; };
const onlyLaptop = (s, what) => { if (s.phone) throw new NotHere(`${what} is not on the phone layout`); };
const onlyPhone = (s, what) => { if (!s.phone) throw new NotHere(`${what} is only on the phone layout`); };
const modal = (s) => s.page.locator('[role=dialog][aria-modal=true]').last().waitFor();
const composer = async (s, text) => { await s.page.locator('.composer textarea').fill(text); await s.tap('.composer .send-round, .composer .btn.send'); };

// ---- the home page's box, answered here: no AI, and the same track each time
async function homeBox(s, { answer, waitMs = 0, status = 200, path = '/' }) {
  const ask = { en: 'Calm piano for studying', ar: 'بيانو هادي للمذاكرة' }[s.lang];
  await s.page.route((u) => u.pathname === '/api/try', async (r) => {
    if (r.request().method() !== 'POST') return r.fulfill({ json: { available: true, packsUrl: `http://127.0.0.1:${s.target.env.packsPort}/packs` } });
    if (waitMs) await new Promise((ok) => setTimeout(ok, waitMs));
    return r.fulfill({ status, json: { packsUrl: `http://127.0.0.1:${s.target.env.packsPort}/packs`, ...answer?.(ask) } }).catch(() => {});
  });
  await s.page.route(/\/api\/try\/event$/, (r) => r.fulfill({ json: { ok: true } }));
  await s.page.route(/\/api\/try\/[^/]+\/precheck$/, (r) => r.fulfill({ json: { ok: true } }));
  await s.go(path);
  await s.page.locator('[data-try][data-try-ready]').waitFor();
  await s.page.locator('#try-request').fill(ask);
  await s.tap('[data-try] .ld-make');
}
/** The home page with its scripts running (landing/homeScroll.ts). */
const home = async (s) => { await s.go('/'); await s.page.locator('.ld-home[data-live]').waitFor(); };
/** The orb plays, and every part of the level is in (they join on the bar line). */
const heard = async (s, level) => { await s.page.locator(`[data-orb-go][data-playing=true]`).waitFor(); await s.page.locator('[data-orb-parts] li[data-s=next]').first().waitFor({ state: 'detached' }); await s.page.locator(`[data-orb][data-level="${level}"]`).waitFor(); };
const song = (extra = {}) => (request) => ({ song: { id: 'shots0000001', request, code: 'setcpm(30)\nnote("c3 eb3 g3 bb3").s("triangle").gain(.4)' }, ...extra });
/** A maker's shared track, in this shot's own account; `version`: a friend's version of it, waiting for the maker. */
async function shared(s, { code = TRACK, version, forWhom } = {}) {
  const w = W[s.lang];
  const a = await s.account({ tracks: three(s.lang, { code, chat: code === TRACK ? chat(s.lang) : undefined }) });
  await s.api('PUT', '/api/account/nickname', { nickname: `Quiet Fox ${a.email.slice(4, a.email.indexOf('@')).slice(-6)}` });
  const { share } = await s.api('POST', `/api/projects/${a.last.slug}/share`, {});
  if (forWhom) await s.api('PUT', `/api/projects/${a.last.slug}/share/for`, forWhom);
  const vid = a.id.replace(/[^a-z0-9]/g, '').slice(0, 12);
  if (version) await s.sql(`insert into share_versions (id, share_id, visitor_id, request, code, base_code, base_updated_at, tries, made_at) values ($1, $2, $3, $4, $5, $6, now(), 1, now())`, [vid, share.id, a.id, w.ask[1], QUIETER, TRACK]);
  return { ...a, share: share.id, version: vid };
}
/** The same browser, signed out: a visitor. */
const asVisitor = (s) => s.context.clearCookies();
const signInSheet = async (s) => { await s.go('/'); await s.tap(s.page.locator('.ld-hero [data-email-signin], [data-email-signin]')); await s.page.locator('.signin-sheet').waitFor(); };

// ---- small sound files for the file tools, made in memory
function wavFile(name, kind, seconds = 4, rate = 22050, gain = 0.5) {
  const n = Math.round(seconds * rate), data = Buffer.alloc(44 + n * 2);
  data.write('RIFF', 0); data.writeUInt32LE(36 + n * 2, 4); data.write('WAVEfmt ', 8); data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 2, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(n * 2, 40);
  const notes = [220, 277.18, 329.63, 246.94];
  for (let i = 0; i < n; i++) {
    const t = i / rate; let v = 0;
    if (kind === 'clean') v = Math.sin(2 * Math.PI * 220 * t);
    else if (kind === 'click') v = Math.sin(2 * Math.PI * 220.13 * t + 0.4);
    else if (kind === 'silent') v = 0;
    else {
      const beat = t % 0.5, f = notes[Math.floor(t / 2) % 4];
      v = 0.6 * Math.sin(2 * Math.PI * f * t) * Math.exp(-beat * 4) + (beat < 0.05 ? Math.sin(2 * Math.PI * 60 * beat) : 0) * 0.8;
      if (kind === 'gap' && t > seconds - 0.4) v = 0;
      if (kind === 'fade' && t > seconds - 3) v *= Math.max(0, (seconds - t) / 3);
    }
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v * gain)) * 32000), 44 + i * 2);
  }
  return { name, mimeType: 'audio/wav', buffer: data };
}
const textFile = () => ({ name: 'shopping-list.txt', mimeType: 'text/plain', buffer: Buffer.from('eggs\nbread\n') });

export function screens(target) {
  const list = [];
  const add = (group, id, open, o = {}) => list.push({ group, id, open, langs: ['en', 'ar'], full: false, ...o });
  const pub = (id, path, o = {}) => add('public', id, async (s) => { await s.go(path); }, { full: true, ...o });

  // ---------------------------------------------------------------- public pages: the site's own list, so a new page is shot too
  for (const r of [...target.routes.publicRoutes('en'), ...target.routes.draftRoutes('en')]) pub(r.basePath === '/' ? 'home' : r.basePath.slice(1).replaceAll('/', '-'), r.basePath);
  pub('404', '/no-such-page');
  pub('daily', '/daily');
  add('public', 'daily-earlier', async (s) => { await s.go(`/daily/${ago(1).toISOString().slice(0, 10)}`); }, { full: true });
  pub('library', '/library');
  pub('library-page', `/library/${target.libraryPages[0]?.id}`);
  add('public', 'library-loops', async (s) => { await s.go(`/loops/${new Date().toISOString().slice(0, 7)}`); }, { full: true });

  add('home', 'home-style-playing', async (s) => { await s.go('/'); await s.page.locator('[data-try][data-try-ready]').waitFor(); await s.tap('[data-try] [data-style]'); await s.page.waitForTimeout(500); });
  add('home', 'home-ideas-more', async (s) => { await home(s); await s.tap('[data-ideas-more] > summary'); });
  add('home', 'home-orb-calm', async (s) => { await home(s); await s.tap('[data-orb-go]'); await heard(s, '0'); });
  add('home', 'home-orb-fight', async (s) => { await home(s); await s.tap(s.page.locator('[data-orb-levels] label').nth(2)); await heard(s, '2'); });
  add('home', 'home-code-line', async (s) => { await home(s); await s.tap(s.page.locator('[data-code-part]').nth(1)); });
  add('home', 'home-open', async (s) => { await home(s); await s.tap('.hm-claude > summary'); await s.tap('.hm-ready > summary'); }, { full: true });
  add('home', 'home-making', (s) => homeBox(s, { answer: song(), waitMs: 60_000 }).then(() => s.page.locator('[data-try-making]').waitFor()));
  add('home', 'home-made', (s) => homeBox(s, { answer: song({ change: { left: 1 } }) }).then(() => s.page.locator('[data-try-song]').waitFor()), { full: true });
  add('home', 'home-keep', async (s) => { await homeBox(s, { answer: song() }); await s.page.locator('[data-try-song]').waitFor(); await s.tap('[data-try-keep]'); await s.page.locator('.signin-sheet').waitFor(); });
  add('home', 'home-make-failed', async (s) => { await homeBox(s, { status: 500, answer: () => ({ error: 'x' }) }); await s.page.waitForTimeout(1200); });
  add('home', 'home-no-budget', async (s) => { await homeBox(s, { answer: () => ({ fallback: true }) }); await s.page.waitForTimeout(1200); });
  add('home', 'home-tiktok', async (s) => { onlyPhone(s, 'TikTok\'s own browser'); await s.go('/go/tiktok'); await s.page.locator('.landing').waitFor(); }, { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_36.5.0 BytedanceWebview/d8a21c6' });
  add('sign-in', 'sign-in', signInSheet);
  add('sign-in', 'sign-in-code', async (s) => { await signInSheet(s); await s.page.locator('#signin-email').fill(`sam.${Date.now().toString(36)}@example.com`); await s.tap('.signin-sheet [data-step=email] button[type=submit]'); await s.page.locator('#signin-code').waitFor(); });
  add('sign-in', 'sign-in-code-wrong', async (s) => { await signInSheet(s); await s.page.locator('#signin-email').fill(`sam.${Date.now().toString(36)}@example.com`); await s.tap('.signin-sheet [data-step=email] button[type=submit]'); await s.page.locator('#signin-code').fill('000000'); await s.page.locator('.signin-error:not(:empty)').waitFor(); });
  add('sign-in', 'sign-in-refused', async (s) => { await s.go('/?error=access_denied'); });
  add('sign-in', 'sign-in-link-expired', async (s) => { await s.go(`/open?link=${'a'.repeat(43)}`); });

  // the game table in use: playing, its nights, its invite, a new theme
  const table = async (s) => { await s.go('/table'); await s.page.locator('.tb-scene').first().waitFor(); };
  add('public', 'table-playing', async (s) => { await table(s); await s.tap(s.page.locator('.tb-scene').first()); await s.page.waitForTimeout(3500); }, { full: true });
  add('public', 'table-nights', async (s) => { await table(s); await s.tap('.tb-nights'); });
  add('public', 'table-invite', async (s) => { await table(s); await s.tap(s.page.locator('.tb-invite').first()); });

  // ---------------------------------------------------------------- a shared track, as a visitor sees it
  add('shared', 'shared-track', async (s) => { const m = await shared(s); await asVisitor(s); await s.go(`/s/${m.share}`); await s.page.locator('.song-play').first().waitFor(); }, { full: true });
  add('shared', 'shared-track-change', async (s) => { const m = await shared(s); await asVisitor(s); await s.go(`/s/${m.share}`); await s.tap(s.page.locator('.song-actions button', { hasText: s.t('chat.pass.typeInstead') })); await s.page.locator('.song-change').waitFor(); }, { full: true });
  add('shared', 'shared-track-code', async (s) => { const m = await shared(s); await asVisitor(s); await s.go(`/s/${m.share}`); await s.tap('details.song-how summary'); }, { full: true });
  add('shared', 'shared-track-for-someone', async (s) => { const m = await shared(s, { forWhom: { occasion: 'graduation', relation: 'friend' } }); await asVisitor(s); await s.go(`/s/${m.share}`); await s.page.locator('.song-for').waitFor(); }, { full: true });
  add('shared', 'shared-track-version', async (s) => { const m = await shared(s, { version: true }); await asVisitor(s); await s.go(`/s/${m.share}/v/${m.version}`); await s.page.locator('.song-play').first().waitFor(); }, { full: true });
  add('shared', 'shared-track-gone', async (s) => { await s.go('/s/abcdefgh'); }, { full: true });
  add('shared', 'shared-board', async (s) => { const m = await shared(s, { code: s.lang === 'ar' ? BOARD_AR : BOARD }); await asVisitor(s); await s.go(`/s/${m.share}?board=1`); await s.page.locator('.tb-scene').first().waitFor(); });
  add('shared', 'embed', async (s) => { const m = await shared(s); await asVisitor(s); await s.go(`/embed/${m.share}`); });

  // ---------------------------------------------------------------- the studio: the first visit
  add('studio', 'app-empty', async (s) => { await s.account(); await s.studio(); await s.page.locator('.ask-cards').waitFor(); }, { full: true });
  add('studio', 'app-empty-board', async (s) => { await s.account(); await s.studio(); await s.tap('.ask-card[data-card=board]'); await s.page.locator('.ask-board').waitFor(); }, { full: true });
  add('studio', 'app-someone', async (s) => { await s.account(); await s.studio(); await s.tap('.ask-card[data-card=someone]'); await s.page.locator('.someone-panel').waitFor(); }, { full: true });
  add('studio', 'app-someone-who', async (s) => { await s.account(); await s.studio(); await s.tap('.ask-card[data-card=someone]'); await s.tap('.someone-panel .someone-box'); await s.page.waitForTimeout(300); }, { full: true });
  add('studio', 'app-someone-ready', async (s) => { await s.account(); await s.studio(); await s.tap('.ask-card[data-card=someone]'); await s.tap('.someone-panel .someone-box'); await s.page.waitForTimeout(300); await s.tap('.someone-panel .someone-box'); await s.page.waitForTimeout(300); }, { full: true });
  add('studio', 'app-ready-tracks', async (s) => { await s.account(); await s.studio(); await s.tap('.ask-card[data-card=ready]'); await s.page.locator('.start-wall').waitFor(); }, { full: true });
  add('studio', 'app-view-question', async (s) => { onlyLaptop(s, 'The question "How do you want to work?"'); await studio(s, { account: { view: null } }); await s.page.locator('.view-choice-options').waitFor(); });

  // ---------------------------------------------------------------- the studio: a track and its chat
  add('studio', 'app-chat', (s) => studio(s));
  add('studio', 'app-chat-long', async (s) => { const st = target.stress; await s.account({ plan: 'pro', tracks: [{ name: s.lang === 'ar' ? 'مشوار الليل في الصحراء مع الدربوكة والعود والناي' : 'Night drive through the desert with darbuka, oud and ney', code: st.CODE, chat: st.chatEntries(s.lang) }] }); await s.studio(); await s.page.locator('.chat .msg').first().waitFor(); });
  add('studio', 'app-change', async (s) => { await studio(s, { last: { chat: chat(s.lang, true) } }); await s.page.locator('.review-bar').first().waitFor(); });
  add('studio', 'app-change-offered', async (s) => {
    const c = chat(s.lang).slice(0, 4); c[3] = { ...c[3], offer: 'shots-offer' };
    await studio(s, { last: { chat: [...c, { role: 'proposal', id: 'shots-offer', baseCode: TRACK, code: QUIETER, summary: W[s.lang].sum, offer: 'shots-offer' }] } });
    await s.page.getByTestId('offer-card').first().waitFor();
  });
  add('studio', 'app-replying', async (s) => { await studio(s); await composer(s, `${W[s.lang].ask[1]} e2e:hang`); await s.page.waitForTimeout(2500); });
  add('studio', 'app-reply-failed', async (s) => { await studio(s); await composer(s, `${W[s.lang].ask[1]} e2e:fail`); await s.page.locator('.chat [role=alert], .chat .err-text').first().waitFor({ timeout: 20_000 }); });
  add('studio', 'app-slash-menu', async (s) => { await studio(s); await s.page.locator('.composer textarea').fill('/'); await s.page.waitForTimeout(300); });
  add('studio', 'app-friend-version', async (s) => { await shared(s, { version: true }); await s.studio(); await s.page.locator('[data-friend-card]').first().waitFor(); });
  add('studio', 'app-welcome-back', async (s) => {
    await studio(s, { account: { usedReplies: 2 } });
    await s.page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('shawarma-seen-day:')) localStorage.setItem(k, '2026-01-01|1767225600000'); });
    await s.studio(); await s.page.locator('.welcome-back').waitFor();
  });
  add('studio', 'app-playing', async (s) => {
    await studio(s);
    await s.page.waitForFunction(() => window.__runtime?.ready === true, null, { timeout: 25_000 }).catch(() => {});
    await s.tap(s.phone ? '.composer .play-bar .player-play' : '.work .player-play', { force: true }); await s.page.waitForTimeout(1500);
  });

  // ---------------------------------------------------------------- the studio: the track's own screens
  add('studio', 'app-player', async (s) => { await studio(s); if (s.phone) { await s.tap('.composer .play-bar-text'); await s.page.locator('.phone-track').waitFor(); } else await s.page.locator('.work .player').waitFor(); });
  add('studio', 'app-player-big', async (s) => { await s.account({ plan: 'pro', tracks: [{ name: W[s.lang].track, code: target.stress.CODE }] }); await s.studio(); if (s.phone) { await s.tap('.composer .play-bar-text'); await s.page.locator('.phone-track').waitFor(); } await s.page.locator('.player-lane').first().waitFor(); });
  add('studio', 'app-editor', async (s) => { await studio(s, { account: { view: 'code' } }); if (s.phone) { await s.actions('studio.phone.seeCode'); await s.page.locator('.phone-code').waitFor(); } else await s.page.locator('.cm-content').waitFor(); });
  add('studio', 'app-editor-error', async (s) => { onlyLaptop(s, 'Editing code'); await studio(s, { account: { view: 'code' }, last: { code: `${TRACK}\nnote("c3 [e3").s(sawtooh)\n` } }); await s.page.locator('.cm-content').waitFor(); await s.page.waitForTimeout(1500); });
  add('studio', 'app-sounds', async (s) => { onlyLaptop(s, 'The Sounds panel'); await studio(s); await s.more('studio.app.tabSounds'); await s.page.locator('.snd-list').waitFor(); await s.page.waitForTimeout(500); });
  add('studio', 'app-history', async (s) => { onlyLaptop(s, 'History'); const a = await studio(s, { before: async (x) => { for (const [i, m] of ['', W[s.lang].ask[1], ''].entries()) await s.sql(`insert into versions (id, project_id, seq, code, source, message, created_at) values (gen_random_uuid(), $1, $2, $3, 'ai', $4, $5)`, [x.last.id, 10 + i, `${TRACK}// ${i}\n`, m, ago(3 - i)]); } }); void a; await s.more('studio.app.tabHistory'); await s.page.waitForTimeout(500); });
  // two downloads: the files are the truth (the server lists the folder), so empty ones of the right length stand in
  const exportFiles = (s) => async (a) => {
    const dir = path.join(s.target.env.prodDataDir, `users/${a.id}/projects/${a.last.id}/exports`);
    fs.mkdirSync(dir, { recursive: true });
    const head = Buffer.alloc(44), rate = 48_000 * 2 * 3, bytes = rate * 30;   // 30 s, 24-bit stereo
    head.write('RIFF', 0); head.writeUInt32LE(36 + bytes, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22); head.writeUInt32LE(48_000, 24); head.writeUInt32LE(rate, 28); head.writeUInt16LE(6, 32); head.writeUInt16LE(24, 34); head.write('data', 36); head.writeUInt32LE(bytes, 40);
    for (const v of ['desert-night-drive', 'desert-night-drive-slow']) { fs.writeFileSync(path.join(dir, `${v}.wav`), head); fs.truncateSync(path.join(dir, `${v}.wav`), 44 + bytes); fs.writeFileSync(path.join(dir, `${v}.mp3`), ''); fs.truncateSync(path.join(dir, `${v}.mp3`), 1_200_000); }
  };
  add('studio', 'app-exports', async (s) => { onlyLaptop(s, 'The Downloads panel'); await studio(s, { account: { plan: 'pro' }, before: exportFiles(s) }); await s.more('studio.app.tabExports'); await s.page.waitForTimeout(600); });
  add('studio', 'app-exports-empty', async (s) => { onlyLaptop(s, 'The Downloads panel'); await studio(s); await s.more('studio.app.tabExports'); await s.page.waitForTimeout(500); });
  add('studio', 'app-export-options', async (s) => { onlyLaptop(s, 'The download options'); await studio(s, { account: { plan: 'pro' } }); await s.tap('.export-opts summary'); });
  add('studio', 'app-log', async (s) => { onlyLaptop(s, 'The Log'); await studio(s); await s.more('studio.app.tabConsole'); });
  add('studio', 'app-more', async (s) => { await studio(s); if (s.phone) await s.actions(); else await s.tap('.more-button'); });
  add('studio', 'app-parts-pack', async (s) => { onlyPhone(s, 'The parts sheet (on a laptop it is part of Downloads)'); await studio(s, { account: { plan: 'pro' } }); await s.actions('studio.parts.get'); await modal(s); await s.page.waitForTimeout(500); });
  add('studio', 'app-take-track', async (s) => { await studio(s); /* Free's Download gives an MP3 at once (three a month): it is the WAV that opens the window */ if (s.phone) await s.actions('account.yours.wav'); else { await s.tap('.export-opts summary'); await s.tap(s.page.locator('.export-opts button', { hasText: s.t('studio.exportOpts.getWav') })); } await modal(s); });
  add('studio', 'app-video', async (s) => { await studio(s); if (s.phone) await s.actions('video.entry'); else { await s.tap('.export-opts summary'); await s.tap(s.page.locator('.export-opts button', { hasText: s.t('video.entry') })); } await s.page.locator('.vf-card, .vf-sheet').first().waitFor(); });
  add('studio', 'app-video-fitted', async (s) => { await studio(s); if (s.phone) await s.actions('video.entry'); else { await s.tap('.export-opts summary'); await s.tap(s.page.locator('.export-opts button', { hasText: s.t('video.entry') })); } await s.tap('.vf-chip'); await s.tap(s.page.locator('.vf-card, .vf-sheet').getByRole('button', { name: s.t('video.fit'), exact: true })); await s.page.locator('.vf-fit').first().waitFor(); });
  add('studio', 'app-share', async (s) => { await studio(s); if (s.phone) { await s.page.evaluate(() => { Object.defineProperty(navigator, 'share', { configurable: true, value: undefined }); Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } }); }); await s.actions('studio.phone.shareLink'); await s.page.locator('.toast').first().waitFor(); } else { await s.tap(s.page.locator('.work-tools > .btn-primary')); await s.page.locator('.share-dialog').waitFor(); } });
  add('studio', 'app-shared', async (s) => { onlyLaptop(s, 'The Share box (a phone hands the link to its own share sheet)'); await shared(s); await s.studio(); await s.tap(s.page.locator('.work-tools > .btn-primary')); await s.page.locator('.share-live').waitFor(); await s.page.waitForTimeout(500); });
  const board = async (s) => { const code = s.lang === 'ar' ? BOARD_AR : BOARD; await s.account({ tracks: [{ name: s.lang === 'ar' ? 'ليلة اللعب' : 'Friday game', code }] }); await s.studio(); if (s.phone) { await s.page.waitForTimeout(600); await s.tap(s.page.locator('.composer button').filter({ hasText: s.t('studio.board.open') })); } await s.page.locator('.tb .tb-scene').first().waitFor(); };
  add('studio', 'app-board', board);
  add('studio', 'app-board-other-device', async (s) => { await board(s); await s.tap(s.page.locator('.tb-other').first()); await s.page.locator('.tb-link').waitFor(); });

  // ---------------------------------------------------------------- the studio: tracks and albums
  const albums = async (s, a) => { const w = W[s.lang]; const { groups } = await s.api('POST', '/api/groups', { name: w.album }).then(async (g) => (g.groups ? g : s.api('GET', '/api/groups'))); await s.api('POST', '/api/groups', { name: s.lang === 'ar' ? 'لعبتي' : 'My game' }); const g = groups.find((x) => x.name === w.album); await s.api('PUT', `/api/projects/${a.tracks[0].slug}/group`, { groupId: g.id }); return g; };
  const tracks = async (s) => { if (s.phone) { await s.tap('.phone-bar .phone-round'); await s.page.locator('.phone-tracks').waitFor(); } else { if (!(await s.page.locator('.sidebar:not([inert])').count())) await s.tap('.chat-songs'); await s.page.locator('.sidebar').waitFor(); } };
  add('studio', 'app-tracks', async (s) => { await studio(s, { before: (a) => albums(s, a) }); await tracks(s); });
  add('studio', 'app-track-menu', async (s) => { onlyLaptop(s, 'A track\'s own menu'); await studio(s); await tracks(s); await s.page.locator('.project-item').first().hover(); await s.tap('.project-more'); await s.page.locator('.menu').first().waitFor(); });
  add('studio', 'app-new-track', async (s) => { await studio(s, { account: { plan: 'pro' } }); await tracks(s); await s.tap(s.phone ? '.phone-tracks .phone-sheet-head .phone-round:last-child' : '.new-project'); await s.page.locator('.ask-cards').waitFor(); });
  add('studio', 'app-new-track-limit', async (s) => { await studio(s); await tracks(s); await s.tap(s.phone ? '.phone-tracks .phone-sheet-head .phone-round:last-child' : '.new-project'); await s.tap('.ask-card[data-card=someone]'); await s.page.locator('.someone-panel').waitFor(); });
  add('studio', 'app-rename', async (s) => { await studio(s); if (s.phone) await s.actions('studio.phone.rename'); else { await tracks(s); await s.page.locator('.project-item').first().hover(); await s.tap('.project-more'); await s.tap(s.page.locator('.menu [role=menuitem]', { hasText: s.t('studio.rename') })); } await modal(s); });
  add('studio', 'app-delete', async (s) => { await studio(s); if (s.phone) await s.actions('studio.phone.delete'); else { await tracks(s); await s.page.locator('.project-item').first().hover(); await s.tap('.project-more'); await s.tap('.menu [role=menuitem].danger'); } await modal(s); });
  add('studio', 'app-albums', async (s) => { onlyLaptop(s, 'Albums'); await studio(s, { before: (a) => albums(s, a) }); await tracks(s); await s.tap('.sidebar-actions .side-row:nth-child(2)'); await s.page.locator('.albums-page').waitFor(); });
  add('studio', 'app-album', async (s) => { onlyLaptop(s, 'Albums'); await studio(s, { before: (a) => albums(s, a) }); await tracks(s); await s.tap('.sidebar-actions .side-row:nth-child(2)'); await s.tap(s.page.locator('.group-card', { hasText: W[s.lang].album })); await s.page.locator('.albums-columns').waitFor(); });
  add('studio', 'app-trash', async (s) => { await studio(s, { before: (a) => s.sql('update projects set trashed_at = now() where id = $1', [a.tracks[0].id]) }); await s.accountMenu('account.menu.trash'); await modal(s); await s.page.waitForTimeout(400); });

  // ---------------------------------------------------------------- account, plans, settings
  add('account', 'account-menu', async (s) => { await studio(s, { account: { usedReplies: 2 } }); await s.accountMenu(); });
  add('account', 'account-menu-pro', async (s) => { await studio(s, { account: { plan: 'pro', usedUsd: 2.4 } }); await s.accountMenu(); await s.page.waitForTimeout(400); });
  add('account', 'account', async (s) => { await studio(s); await s.accountMenu('account.title'); await modal(s); await s.page.waitForTimeout(400); });
  add('account', 'account-delete', async (s) => { await studio(s); await s.accountMenu('account.title'); await modal(s); await s.tap(s.page.locator('[role=dialog][aria-modal=true] button.danger, [role=dialog][aria-modal=true] .btn-danger')); await s.page.waitForTimeout(300); });
  for (const tab of ['claude', 'appearance', 'editor', 'audio']) add('account', `settings-${tab === 'claude' ? 'plan' : tab}`, async (s) => { await studio(s, { account: { plan: 'pro', usedUsd: 2.4 } }); await s.accountMenu('account.menu.settings'); await s.tap(`#settings-tab-${tab}`); await s.page.waitForTimeout(300); });
  const upgrade = async (s) => { await studio(s, { account: { usedReplies: 2 } }); await s.accountMenu(); await s.tap('.account-plan .btn-primary'); await s.page.locator('.upgrade-options').waitFor(); };
  add('account', 'upgrade', upgrade);
  add('account', 'upgrade-studio', async (s) => { await upgrade(s); await s.tap('.upgrade-switch'); });
  add('account', 'usage', async (s) => { onlyLaptop(s, 'The usage card in the track list (a phone shows usage in the account menu)'); await studio(s, { account: { plan: 'pro', usedUsd: 4.9 } }); await tracks(s); await s.page.locator('.usage-card, [class*=usage]').first().waitFor(); });
  add('account', 'limit-free', async (s) => { await studio(s, { account: { usedReplies: 5 } }); await s.page.locator('.chat-limit').waitFor(); });
  add('account', 'limit-pro', async (s) => { await studio(s, { account: { plan: 'pro', usedUsd: 6.5 } }); await s.page.locator('.chat-limit').waitFor(); });
  add('account', 'billing-success', async (s) => { await s.account({ plan: 'pro' }); await s.go('/billing/success'); await s.page.waitForTimeout(1200); });
  add('account', 'billing-manage-failed', async (s) => { await s.account(); await s.go('/billing/manage'); await s.page.waitForTimeout(1200); });
  add('account', 'billing-studio', async (s) => { await s.account(); await s.go('/billing/studio'); await s.page.waitForTimeout(1200); });
  add('account', 'development', async (s) => { await s.account(); await s.go('/development'); await s.page.locator('.dev-section').first().waitFor(); }, { full: true });
  add('account', 'development-key', async (s) => { const a = await s.account({ plan: 'pro' }); await s.sql(`insert into api_keys (id, user_id, name, key_hash, last4, scopes, created_at, last_used_at) values (gen_random_uuid(), $1, 'My laptop', decode(md5(gen_random_uuid()::text), 'hex'), 'x7Qa', '{}', now() - interval '6 days', now() - interval '2 hours')`, [a.id]); await s.go('/development'); await s.page.locator('.dev-row').first().waitFor(); }, { full: true });
  const consent = async (s) => {
    const back = 'http://127.0.0.1:9/callback';
    const client = await s.api('POST', '/oauth/register', { client_name: 'Claude', redirect_uris: [back], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] });
    await s.page.goto(`/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: back, code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', code_challenge_method: 'S256', state: 'x', resource: `${s.base}/mcp` })}`);
    await s.page.locator('.consent-shell, .consent-card').first().waitFor();
    if (s.lang === 'ar' && !new URL(s.page.url()).pathname.startsWith('/ar')) { const u = new URL(s.page.url()); await s.page.goto(`/ar${u.pathname}${u.search}`); await s.page.locator('.consent-shell, .consent-card').first().waitFor(); }
  };
  add('account', 'consent', async (s) => { await s.account(); await consent(s); await s.page.waitForTimeout(400); });
  add('account', 'consent-signed-out', consent);

  // ---------------------------------------------------------------- banners and errors
  const banner = (id, o) => add('banners', id, async (s) => { await studio(s, o(s)); await s.page.locator('.app-banner').first().waitFor(); });
  banner('banner-payment-failed', () => ({ account: { plan: 'pro', subscription: { status: 'past_due', past_due_since: ago(1) } } }));
  banner('banner-payment-paused', () => ({ account: { plan: 'pro', subscription: { status: 'past_due', past_due_since: ago(40), current_period_end: ago(33) } } }));
  banner('banner-trial-ends', () => ({ account: { plan: 'pro', subscription: { status: 'trialing', current_period_start: ago(6), current_period_end: ago(-1), trial_end: ago(-1) } } }));
  const grant = (s, a, days, test = null) => s.sql(`insert into plan_overrides (user_id, plan, until, created_by, test_id) values ($1, 'pro', $2, 'e2e-admin@example.com', $3)`, [a.id, ago(-days), test]);
  banner('banner-free-pro-ends', (s) => ({ before: (a) => grant(s, a, 3) }));
  banner('banner-terms-changed', (s) => ({ before: (a) => s.sql(`update users set terms_version = '2000-01-01' where id = $1`, [a.id]) }));
  const inTest = async (s, a, endsIn) => { const [{ id }] = await s.sql(`insert into tests (name, days, starts_at, ends_at, created_by) values ($1, 14, $2, $3, 'e2e-admin@example.com') returning id`, ['Game Masters', ago(14 - endsIn), ago(-endsIn)]); await s.sql(`insert into test_members (test_id, user_id, added_by) values ($1, $2, 'e2e-admin@example.com')`, [id, a.id]); await grant(s, a, endsIn, id); };
  banner('banner-test', (s) => ({ before: (a) => inTest(s, a, 9) }));
  add('banners', 'test-ends', async (s) => { await studio(s, { before: (a) => inTest(s, a, 0.02) }); await s.page.waitForTimeout(800); if (!(await s.page.locator('[data-testid=test-ask], .test-ask').count())) throw new Error('the test\'s end card is not there'); });
  add('banners', 'offline', async (s) => { await s.account({ tracks: three(s.lang) }); await s.studio(); await s.page.route((u) => u.pathname.startsWith('/api/'), (r) => r.abort()); await composer(s, W[s.lang].ask[1]); await s.page.locator('.banner[role=alert], .chat [role=alert]').first().waitFor({ timeout: 20_000 }); });
  add('banners', 'offline-at-start', async (s) => { await s.account({ tracks: three(s.lang) }); await s.page.route((u) => u.pathname.startsWith('/api/'), (r) => r.abort()); await s.page.goto(s.at('/')); await s.page.locator('.app').waitFor(); await s.page.waitForTimeout(1000); });

  // ---------------------------------------------------------------- game nights: notes to a board, and a shared board
  const NOTES = {
    en: '1. The Drunken Goat: they meet Mira in the tavern. She lies about the map.\n2. The harbour in heavy rain\n3. The Zanthar\n4. The crypt: stairs go down, traps in the second hall\n5. The boss',
    ar: '1. الخان: يقابلون ميرا التاجرة. تكذب عليهم بخصوص الخريطة.\n2. الميناء تحت مطر قوي\n3. الزنثار\n4. السرداب: درج ينزل وفخاخ في القاعة الثانية\n5. الوحش الأخير',
  };
  const live = async (s) => { await s.go('/table'); await s.page.locator('[data-table-room][data-live]').waitFor({ timeout: 30_000 }); await s.page.locator('.tb-scene').first().waitFor(); };
  const notesSheet = async (s) => { await live(s); await s.tap('.tb-nights'); await s.tap(s.page.getByRole('button', { name: s.t('table.notes'), exact: true })); await s.page.locator('.tb-long').waitFor(); };
  const fromNotes = async (s) => { await notesSheet(s); await s.page.locator('.tb-long').fill(NOTES[s.lang]); await s.tap(s.page.getByRole('button', { name: s.t('table.notes.make'), exact: true })); await s.page.locator('.tb-strip').waitFor(); };
  const shareSheet = async (s) => { await fromNotes(s); await s.tap(s.page.locator('.tb-picker').getByRole('button', { name: s.t('table.board.share'), exact: true })); await s.page.locator('.tb-inside').waitFor(); };
  const linked = async (s) => { await shareSheet(s); await s.tap(s.page.getByRole('button', { name: s.t('table.board.make'), exact: true })); await s.page.locator('.tb-address').waitFor(); await s.page.locator('.tb-sheet [role=status]').waitFor(); };
  add('table', 'table-notes-empty', notesSheet);
  add('table', 'table-notes-filled', async (s) => { await notesSheet(s); await s.page.locator('.tb-long').fill(NOTES[s.lang]); });
  add('table', 'table-notes-board', fromNotes, { full: true });
  add('table', 'table-notes-edit', async (s) => { await fromNotes(s); await s.tap(s.page.locator('.tb-strip .tb-keep')); await s.page.locator('.tb-order li.guess').first().waitFor(); });
  add('table', 'table-share-before', shareSheet);
  add('table', 'table-share-made', linked);
  add('table', 'table-nights-list', async (s) => {
    await linked(s);
    await s.page.keyboard.press('Escape');
    await s.page.evaluate((ar) => {
      const kept = JSON.parse(localStorage.getItem('shawarma.nights'));
      const [first] = kept.nights;
      kept.nights.push({ ...first, id: 'shotsnight2', name: ar ? 'ليلة التنين' : 'The night of the dragon under the old mountain', folder: ar ? 'حملة البحر' : 'The Drowned Coast', at: first.at - 1000 }, { ...first, id: 'shotsnight3', name: '', at: first.at - 2000 });
      localStorage.setItem('shawarma.nights', JSON.stringify(kept));
    }, s.lang === 'ar');
    await s.page.reload();
    await s.page.locator('[data-table-room][data-live]').waitFor({ timeout: 30_000 });
    await s.tap('.tb-nights');
    await s.page.locator('.tb-night').nth(2).waitFor();
  });
  add('table', 'shared-board-page', async (s) => {
    await linked(s);
    const url = new URL((await s.page.locator('.tb-address').innerText()).trim());
    await s.page.evaluate(() => localStorage.clear());
    await s.page.goto(url.pathname);
    await s.page.locator('.tb-strip').waitFor();
  }, { full: true });
  add('table', 'shared-board-gone', async (s) => { await s.go('/table/b/abcdefghjk'); await s.page.locator('.tb-gone h1').waitFor(); }, { full: true });

  // ---------------------------------------------------------------- downloads: an exact length, one theme for a whole game
  add('studio', 'app-export-exact', async (s) => { onlyLaptop(s, 'The download options (a phone gets a length through Music for my video)'); await studio(s, { account: { plan: 'pro' } }); await s.tap('.export-opts summary'); await s.tap(s.page.locator('.export-options label.check', { hasText: s.t('studio.exportOpts.exact') })); await s.page.locator('.export-lengths').waitFor(); await s.page.locator('.export-lengths').evaluate((e) => e.scrollIntoView({ block: 'center' })); });
  add('studio', 'app-game-theme', async (s) => {
    await studio(s, { account: { plan: 'pro' } });
    if (s.phone) await s.actions('studio.game.title'); else await s.more('studio.app.tabExports');
    await s.page.locator('.game-theme').waitFor();
    await s.page.waitForTimeout(400);
    await s.page.locator('.game-theme').evaluate((e) => e.scrollIntoView({ block: 'end' }));
  });

  // ---------------------------------------------------------------- the admin (English only, at one address)
  const admin = (id, path, o = {}) => add('admin', `admin-${id}`, async (s) => { await s.signIn('e2e-admin@example.com', 'Admin Person'); await s.page.goto(path); await s.page.locator('.admin').first().waitFor(); await s.page.waitForTimeout(400); await o.then?.(s); }, { langs: ['en'], full: true });
  for (const p of ['overview', 'users', 'free-pro', 'subscriptions', 'revenue', 'payments', 'retention', 'funnel', 'emails', 'activity', 'shared-tracks', 'ai-spending', 'issues', 'unmet', 'automations', 'audit-log', 'settings']) admin(p, `/admin/${p}`);
  admin('activity-library', '/admin/activity?tab=library');
  add('admin', 'admin-shared-boards', async (s) => {
    await shared(s);
    // names of this shot's own: a board that was taken down cannot be shared again
    const stamp = `${Date.now().toString(36)}${s.look.width}`;
    const night = (id, name) => ({ night: { v: 1, id, name, at: 0, themes: [], scenes: ['tavern/tavern', 'dungeon/halls', 'dungeon/boss'].map((ready, i) => ({ id: `s${i}`, src: { ready }, ...(i ? {} : { name: `Scene ${stamp}` }) })) } });
    const made = [];
    for (const [i, name] of ['Friday at the Drunken Goat', 'The very long night of the drowned king and everyone who sailed with him', 'ليلة الخان'].entries()) made.push(await s.api('POST', '/api/table/boards', night(`shots${stamp}${i}`, name)));
    await s.api('POST', `/api/table/boards/${made[1].id}/report`, { reason: 'It names a real person in a scene name, and the person asked for it to come down.' });
    await s.context.clearCookies();
    await s.signIn('e2e-admin@example.com', 'Admin Person');
    await s.api('POST', `/api/admin/table-boards/${made[2].id}/take-down`, { down: true });
    await s.page.goto('/admin/shared-tracks');
    await s.page.getByText('Shared boards').first().waitFor();
    await s.page.getByText('Friday at the Drunken Goat').first().waitFor();
  }, { langs: ['en'], full: true });
  add('admin', 'admin-user', async (s) => { const [u] = await s.sql(`select id from users where email = 'maya@example.com'`); await s.signIn('e2e-admin@example.com', 'Admin Person'); await s.page.goto(`/admin/users/${u.id}`); await s.page.locator('.admin').first().waitFor(); await s.page.waitForTimeout(500); }, { langs: ['en'], full: true });
  add('admin', 'admin-menu', async (s) => { if (s.look.width >= 768) throw new NotHere('The admin\'s menu button is only under 768 px'); await s.signIn('e2e-admin@example.com', 'Admin Person'); await s.page.goto('/admin/overview'); await s.page.locator('.admin').first().waitFor(); await s.tap(s.page.locator('.admin button[aria-expanded]')); await s.page.waitForTimeout(400); }, { langs: ['en'] });
  add('admin', 'admin-refused', async (s) => { await s.account(); await s.page.goto('/admin'); await s.page.waitForTimeout(800); }, { langs: ['en'] });

  // ---------------------------------------------------------------- reach: "Hear a track", the file tools, the weekly
  // mail
  const hearOn = async (s) => { await home(s); await s.tap('[data-hear-now]'); await s.page.locator('[data-hear-now][data-on=true]').waitFor(); await s.page.locator('.ld-home[data-heard]').waitFor({ timeout: 8000 }).catch(() => {}); await s.page.waitForTimeout(1500); };
  add('reach', 'home-hear-playing', hearOn);
  add('reach', 'home-hear-heard', async (s) => { await hearOn(s); await s.tap('[data-hear-now]'); await s.page.locator('[data-hear-now][data-on=false]').waitFor(); });
  add('reach', 'home-hear-box-focus', async (s) => { await home(s); await s.page.locator('#try-request').focus(); });
  add('reach', 'home-hear-box-typed', async (s) => { await home(s); await s.page.locator('#try-request').fill({ en: 'Calm piano for studying', ar: 'بيانو هادي للمذاكرة' }[s.lang]); await s.page.evaluate(() => document.activeElement.blur()); });

  const LONG = 'My very long boss fight music FINAL final version 2 (the good loop) exported from the DAW with every stem.wav';
  const UNBROKEN = 'boss_fight_music_final_final_version_2_exported_with_all_the_stems_and_no_spaces_at_all.wav';
  const tool = async (s, path, files, { wait = 'panel', then } = {}) => {
    await s.go(path);
    await s.page.locator('[data-file-tool][data-ready]').waitFor();
    if (files) {
      await s.page.locator('[data-ft-input]').setInputFiles(files);
      await s.page.waitForFunction((w) => { const r = document.querySelector('[data-file-tool]'); if (r.dataset.busy) return false; return w === 'panel' ? !r.querySelector('[data-ft-panel]').hidden : (r.querySelector('[data-ft-found]').dataset.verdict ?? '') !== ''; }, wait, { timeout: 30_000 });
    }
    await then?.(s);
    // the tool alone: the words under it are in the empty page's own shot
    await s.page.addStyleTag({ content: '.ld-made > main, .ld-made > footer { display: none !important }' });
    await s.page.waitForTimeout(250);
  };
  const state = (id, path, files, o) => add('reach', id, async (s) => tool(s, path, files?.(), o), { full: true });
  const LOOP = '/tools/seamless-loop', LEN = '/tools/music-length', LOUD = '/tools/loudness';
  const press = (sel) => async (s) => { await s.tap(sel); await s.page.locator(`${sel}[data-playing=true]`).waitFor(); };
  const choose = (value) => async (s) => { await s.tap(s.page.locator(`label.tl-choice:has(input[value="${value}"])`)); await s.page.waitForTimeout(250); };
  state('loop-clean', LOOP, () => wavFile('clean-loop.wav', 'clean'));
  state('loop-gap', LOOP, () => wavFile('gap-loop.wav', 'gap'));
  state('loop-click', LOOP, () => wavFile('click-loop.wav', 'click'));
  state('loop-fades', LOOP, () => wavFile('fading-track.wav', 'fade'));
  state('loop-long-name', LOOP, () => wavFile(LONG, 'gap'));
  state('loop-unbroken-name', LOOP, () => wavFile(UNBROKEN, 'click'));
  state('loop-fix-quiet', LOOP, () => wavFile('click-loop.wav', 'click'), { then: choose('quiet') });
  state('loop-fix-fade', LOOP, () => wavFile('click-loop.wav', 'click'), { then: choose('fade') });
  state('loop-fix-as-is', LOOP, () => wavFile('gap-loop.wav', 'gap'), { then: choose('as-is') });
  state('loop-playing', LOOP, () => wavFile('gap-loop.wav', 'gap'), { then: press('[data-ft-play]') });
  state('loop-join-playing', LOOP, () => wavFile('gap-loop.wav', 'gap', 20), { then: press('[data-ft-second]') });
  state('loop-wrong-file', LOOP, () => textFile(), { wait: 'message' });
  state('loop-broken-wav', LOOP, () => ({ name: 'broken.wav', mimeType: 'audio/wav', buffer: Buffer.from('RIFF this is not sound at all') }), { wait: 'message' });
  state('loop-too-long', LOOP, () => wavFile('ten-minutes-and-more.wav', 'clean', 601, 4000), { wait: 'message' });
  state('loop-wrong-after-good', LOOP, () => wavFile('gap-loop.wav', 'gap'), { then: async (s) => { await s.page.locator('[data-ft-input]').setInputFiles(textFile()); await s.page.waitForFunction(() => !document.querySelector('[data-file-tool]').dataset.busy && document.querySelector('[data-ft-panel]').hidden); } });
  state('length-file', LEN, () => wavFile('theme.wav', 'beat', 24));
  state('length-long-name', LEN, () => wavFile(LONG, 'beat', 24));
  const chip = (v) => async (s) => { await s.tap(`[data-ft-set="${v}"]`); await s.page.waitForTimeout(500); };
  state('length-030', LEN, () => wavFile('theme.wav', 'beat', 24), { then: chip('0:30') });
  state('length-6000', LEN, () => wavFile('theme.wav', 'beat', 24), { then: chip('60:00') });
  state('length-fade', LEN, () => wavFile('theme.wav', 'beat', 24), { then: choose('fade') });
  state('length-bad', LEN, () => wavFile('theme.wav', 'beat', 24), { then: async (s) => { await s.page.locator('[data-ft-target]').fill('abc'); await s.page.waitForTimeout(500); } });
  state('length-free', LEN, () => wavFile('slow-drift.wav', 'clean', 24), { then: chip('2:00') });
  state('length-playing', LEN, () => wavFile('theme.wav', 'beat', 24), { then: press('[data-ft-play]') });
  state('length-join-playing', LEN, () => wavFile('theme.wav', 'beat', 24), { then: async (s) => { await s.tap('[data-ft-set="2:00"]'); await s.page.waitForTimeout(500); await press('[data-ft-second]')(s); } });
  state('length-wrong-file', LEN, () => textFile(), { wait: 'message' });
  const many = (n) => () => Array.from({ length: n }, (_, i) => wavFile([ 'menu.wav', UNBROKEN, 'موسيقى القائمة الرئيسية النسخة الأخيرة.wav', 'battle theme.wav', LONG ][i % 5].replace('.wav', `${i > 4 ? ` ${i}` : ''}.wav`), i === 7 ? 'silent' : 'beat', 3, 22050, [0.8, 0.2, 0.05, 0.5][i % 4]));
  state('loud-1', LOUD, () => [wavFile('menu.wav', 'beat', 4)]);
  state('loud-3', LOUD, many(3));
  state('loud-12', LOUD, many(12));
  for (const v of ['-16', '-18', '-23']) state(`loud-3-level${v}`, LOUD, many(3), { then: async (s) => { if (!(await s.page.locator(`input[name=ft-level][value="${v}"]`).count())) throw new NotHere(`no level ${v}`); await choose(v)(s); } });
  state('loud-some-left', LOUD, () => [...many(2)(), textFile()]);
  state('loud-wrong-file', LOUD, () => [textFile()], { wait: 'message' });

  // the weekly mail on the daily and library pages: the switch is a setting of our own database
  const mailBox = async (s, path, address) => {
    await s.sql(`insert into app_settings (key, value, updated_by) values ('trackMail', 'true'::jsonb, 'e2e@example.com') on conflict (key) do update set value = excluded.value`);
    await s.go(path);
    const box = s.page.locator('.track-mail').first();
    await box.waitFor();
    if (address) { await box.locator('input').fill(address(s)); await s.tap('.track-mail button[type=submit]'); await s.page.locator('.track-mail [role=alert], .track-mail [role=status]').first().waitFor(); }
    await box.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await s.page.waitForTimeout(250);
  };
  for (const [name, path] of [['daily', '/daily'], ['library', '/library'], ['library-page', `/library/${target.libraryPages[0]?.id}`]]) {
    add('reach', `mail-${name}-rest`, (s) => mailBox(s, path));
    add('reach', `mail-${name}-bad`, (s) => mailBox(s, path, () => 'sam@example'));
    add('reach', `mail-${name}-sent`, (s) => mailBox(s, path, () => `sam.${Date.now().toString(36)}@example.com`));
  }

  // private notes in Edit: a long one, and several lines
  add('reach', 'table-notes-long', async (s) => {
    await fromNotes(s); await s.tap(s.page.locator('.tb-strip .tb-keep')); await s.page.locator('.tb-order li').first().waitFor();
    const notes = s.lang === 'ar'
      ? ['ميرا تكذب عليهم بخصوص الخريطة، وتعرف مكان السرداب الحقيقي لكنها تبيعه لمن يدفع أكثر في السوق', 'سطر أول\nسطر ثاني\nسطر ثالث', 'x'.repeat(10)]
      : ['Mira lies to them about the map she sold, and she knows where the real crypt is but sells it to whoever pays most at the market', 'First line\nSecond line\nThird line', 'Supercalifragilisticexpialidocious_password_of_the_vault_door_is_written_here'];
    const fields = s.page.locator('.tb-order textarea');
    for (const [i, n] of notes.entries()) await fields.nth(i).fill(n);
    await s.page.waitForTimeout(250);
  });

  // shared tracks and boards with rows worth reading
  add('reach', 'admin-shares-full', async (s) => {
    const stamp = `${Date.now().toString(36)}${s.look.width}`;
    const m = await shared(s);
    await s.sql(`update users set email = $2 where id = $1`, [m.id, `a.very.long.address.of.a.maker.${stamp}@example.com`]);
    await s.api('POST', '/api/table/boards', { night: { v: 1, id: `r${stamp}`.slice(0, 20), name: 'The very long night of the drowned king and everyone who sailed with him', at: 0, themes: [], scenes: ['tavern/tavern', 'dungeon/halls'].map((ready, i) => ({ id: `s${i}`, src: { ready }, name: `The hall of the sleeping giant ${i}` })) } });
    await s.sql(`update shares set plays = 12345, remix_count = 678, report_count = 3, last_report = $2 where id = $1`, [m.share, 'This uses a melody I wrote and I did not agree to it being shared here, please take it down as soon as you can.']).catch(() => {});
    await s.context.clearCookies();
    await s.signIn('e2e-admin@example.com', 'Admin Person');
    await s.page.goto('/admin/shared-tracks');
    await s.page.getByText('Shared boards').first().waitFor();
    await s.page.locator('.adm-shares tbody tr').first().waitFor();
    await s.page.waitForTimeout(500);
  }, { langs: ['en'], full: true });

  return list;
}

/** What the public and admin screens need once per run: today's track and earlier ones, a library page, a loop pack, and some people. */
export async function seed(s, log) {
  const { sql, api } = s;
  if ((await sql(`select 1 from daily_tracks where made_on < current_date - 2`)).length) return;   // done already (servers kept from an earlier run)
  const wait = async (what, fn, ms = 240_000) => { const until = Date.now() + ms; while (!(await fn())) { if (Date.now() > until) throw new Error(`waited too long for ${what}`); await new Promise((r) => setTimeout(r, 1000)); } };
  await sql(`update daily_budgets set daily_usd = 1000`);
  await s.signIn('e2e-admin@example.com', 'Admin Person');
  const count = async (q, v) => Number((await sql(q, v))[0].n);
  const page = s.target.libraryPages[0].id, month = new Date().toISOString().slice(0, 7);
  log('waiting for the daily, library and loop machines (fake AI)');
  // nothing waits for a person: the machines publish what their checks pass
  await wait('the daily track', async () => (await count(`select count(*)::int as n from daily_tracks where state = 'passed'`)) >= 1);
  await wait('the library page', async () => (await count(`select count(*)::int as n from library_pages where page_id = $1 and unpublished_at is null`, [page])) === 1);
  await wait('the loop pack', async () => (await count(`select count(*)::int as n from loop_packs where month = $1 and published_at is not null`, [month])) === 1).catch((e) => log(e.message));
  for (const [i, [rid, en, ar, req, reqAr]] of [['rain-roof', 'Rain on the roof', 'مطر على السطح', 'soft piano and rain for study', 'بيانو ناعم ومطر للمذاكرة'], ['oud-bass-drive', 'Desert drive', 'مشوار البر', 'a steady beat with oud and deep bass for a long drive', 'إيقاع ثابت بعود وباص عميق لمشوار طويل'], ['tavern-night', 'Tavern night', 'ليلة الخان', 'slow tavern music with flute and hand drum', 'لحن خان بطيء بفلوت وطبلة يد']].entries()) {
    await sql(`insert into daily_tracks (id, request_id, request_en, request_ar, title_en, title_ar, code, shape, checks, made_on, state, day, decided_by, decided_at, plays, make_own) values ($1, $2, $3, $4, $5, $6, $7, '', '{}', $8, 'passed', $8, 'e2e-admin@example.com', now(), $9, $10)`,
      [`shotsday000${i}`, rid, req, reqAr, en, ar, 'setcpm(26)\ns("bd*2, hh*4").bank("808").gain(.6)', ago(i + 1).toISOString().slice(0, 10), 40 - i * 10, i]);
  }
  // people for the admin's tables
  const people = [['maya@example.com', 'Maya Stone', 'pro', 2.1], ['leo@example.com', 'Leo Park', 'free', 0], ['nora@example.com', 'Nora Quinn', 'studio', 7.4], ['omar@example.com', 'Omar Vale', 'free', 0], ['ines@example.com', 'Ines Moreau', 'free', 0]];
  for (const [i, [email, name, plan, usd]] of people.entries()) {
    const [{ id }] = await sql(`insert into users (id, email, name, google_sub, created_at, signup_source, free_taste_replies) values (gen_random_uuid(), $1, $2, $3, $4, $5, $6) returning id`, [email, name, `shots-${i}`, ago(3 + i * 6), i % 2 ? 'tiktok' : null, i]);
    if (plan !== 'free') await sql(`insert into subscriptions (user_id, plan, status, polar_customer_id, polar_subscription_id, billing_interval, current_period_start, current_period_end) values ($1, $2, 'active', $3, $4, 'month', $5, $6)`, [id, plan, `cus_p${i}`, `sub_p${i}`, ago(5), ago(-25)]);
    const [p] = await sql(`insert into projects (id, owner_id, slug, name, code, created_at, updated_at) values (gen_random_uuid(), $1, $2, $3, $4, $5, $5) returning id`, [id, `track-${i}`, `Track of ${name}`, TRACK, ago(2 + i)]);
    if (usd) await sql(`insert into usage_events (user_id, project_id, model, input_tokens, output_tokens, cost_usd, created_at) values ($1, $2, 'claude-e2e', 90000, 9000, $3, now() - interval '1 day')`, [id, p.id, usd]);
  }
  await sql(`insert into sound_gaps (sound, kind, used_instead) values ('theremin', 'sound', 'sine'), ('hurdy gurdy', 'sound', 'gm_violin')`);
  await sql(`insert into user_reports (page, text) values ('/contact', 'What I saw: the reply was cut off')`);
}
