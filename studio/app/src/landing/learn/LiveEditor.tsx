// The guides' live editor itself (liveCode.ts loads it with the first tap): the app's own code editor and sound engine,
// with Play, plain words when the code is wrong, and the way on into the app with exactly this code.
// - The engine is a player of its own, not the page's shared one (runtime/client.ts getRuntime): the home page's box
//   reports that one's errors to our log, and an engine's words can hold a piece of the visitor's code.
// - No server check before a play: the code stays in this browser until the visitor saves it as a track. It is only ever
//   the visitor's own or a guide's, it never plays by itself, and the engine's sandbox and loop guards hold as everywhere.
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { claimSound, onOtherSound } from '../../audio/oneSound';
import { Editor, type EditorHandle } from '../../editor/Editor';
import { href, t } from '../../i18n';
import { RuntimeClient, setSoundPacks } from '../../runtime/client';
import { RuntimeError } from '../../runtime/errors';
import { PlayIcon } from './Code';
import { isEnter } from '../../shell/keys';
import { carryCode, GUIDE_OPEN, saveCode, savedCode } from './guideCode';
import { missingSound, troubleOf, type Trouble } from './liveTrouble';
import { addCall, type LiveAsk, type LivePanel } from './liveCode';

/** After the last key, how long until the change is heard (at the next cycle). */
const HEAR_AFTER_MS = 700;

interface Props { first: string; mine: boolean; before: string | null; opener: HTMLElement | null; runtime: RuntimeClient; signedIn: boolean | null; host: HTMLElement; panel: Ref<LivePanel> }

function LiveEditor({ first, mine, before, opener: firstOpener, runtime, signedIn, host, panel }: Props) {
  const editor = useRef<EditorHandle>(null);
  const opener = useRef(firstOpener);
  const typed = useRef(mine);           // what is in the editor is the visitor's own work
  const loading = useRef(false);        // the change under way is ours, not typing
  const timer = useRef(0);
  const turn = useRef(0);               // an answer about older code says nothing any more
  const playingNow = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(true);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [kept, setKept] = useState(true);
  const [empty, setEmpty] = useState(!first.trim());
  const [back, setBack] = useState<string | null>(before);

  const isSheet = () => getComputedStyle(host.parentElement!).position === 'fixed';
  const settle = (p: Promise<unknown>) => {
    const mineNow = ++turn.current;
    return p.then(() => { if (mineNow === turn.current) setTrouble(null); }, (e: unknown) => { if (mineNow === turn.current) setTrouble(troubleOf(e)); });
  };
  /** The code as it is now: from silence a play; while it plays, in at the next cycle with no restart. */
  const hear = useCallback(() => {
    const ed = editor.current;
    window.clearTimeout(timer.current);
    if (!ed || !ed.getCode().trim()) return;
    if (playingNow.current) { void settle(ed.swap(ed.getCode(), false)); return; }
    claimSound('guide');
    setBusy(true);
    void settle(ed.play()).then(() => setBusy(false));
  }, []);
  const stop = useCallback(() => { window.clearTimeout(timer.current); editor.current?.stop(); }, []);

  const changed = (code: string) => {
    setEmpty(!code.trim());
    window.clearTimeout(timer.current);
    if (!loading.current) { typed.current = true; setKept(saveCode(code)); }
    if (playingNow.current) timer.current = window.setTimeout(hear, HEAR_AFTER_MS); else setTrouble(null);
  };
  const put = (code: string, own: boolean) => {
    loading.current = !own;
    editor.current?.setCode(code);
    loading.current = false;
    typed.current = own;
    // a tapped example is heard at once when the editor is playing
    if (playingNow.current) hear();
  };

  useEffect(() => {
    const offs = [
      runtime.on('started', () => { playingNow.current = true; setPlaying(true); claimSound('guide'); }),
      runtime.on('stopped', () => { playingNow.current = false; setPlaying(false); }),
      // a mistake that shows only while it plays
      runtime.on('error', (m) => setTrouble(troubleOf(new RuntimeError(m.error)))),
      runtime.on('log', (m) => { const name = missingSound(m.message); if (name) setTrouble({ text: t('learn.live.noSound', { name }) }); }),
      runtime.on('reloaded', () => setTrouble({ text: t('learn.live.stopped') })),
      onOtherSound('guide', () => { if (playingNow.current) stop(); }),
    ];
    return () => offs.forEach((off) => off());
  }, [runtime, stop]);

  /** Brings the editor to the visitor: the sheet opens, the tapped example stays above it; a laptop types at once. */
  const bring = useCallback(() => {
    const sheet = isSheet();
    if (!sheet && matchMedia('(hover: hover)').matches) editor.current?.getView()?.focus(); else host.focus({ preventScroll: true });
    if (!sheet || !opener.current) return;
    const row = opener.current.closest('tr, .ld-codefig') ?? opener.current;
    requestAnimationFrame(() => {
      const over = row.getBoundingClientRect().bottom - host.getBoundingClientRect().top;
      // the page scrolls as a whole on the public site (seo/site.css)
      if (over > 0) window.scrollBy({ top: Math.min(over + host.offsetHeight / 8, row.getBoundingClientRect().top) });
    });
  }, [host]);
  useEffect(bring, [bring]);
  const show = () => { flushSync(() => setOpen(true)); bring(); };

  useImperativeHandle(panel, () => ({
    ask: (a, from) => {
      opener.current = from ?? opener.current;
      const now = editor.current?.getCode() ?? '';
      if (a.how === 'edit' && a.code !== now) {
        if (typed.current && now.trim()) setBack(now);
        put(a.code, false);
      } else if (a.how === 'add') put(now.trim() ? addCall(now, a.call) : a.run, now.trim() !== '');
      show();
    },
  }));

  // the page keeps room under its end for the sheet, and the sheet stays above a phone's keyboard
  useLayoutEffect(() => {
    const landing = host.closest<HTMLElement>('.landing');
    const vv = window.visualViewport;
    const fit = () => {
      landing?.style.setProperty('--ld-live-h', `${host.offsetHeight}px`);
      host.style.setProperty('--ld-live-kb', `${vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0}px`);
      host.style.setProperty('--ld-live-vh', `${vv?.height ?? window.innerHeight}px`);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(host);
    vv?.addEventListener('resize', fit);
    vv?.addEventListener('scroll', fit);
    fit();
    return () => { ro.disconnect(); vv?.removeEventListener('resize', fit); vv?.removeEventListener('scroll', fit); };
  }, [host]);
  useLayoutEffect(() => { host.dataset.state = open ? 'open' : 'bar'; }, [host, open]);

  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && isEnter(e)) { e.preventDefault(); e.stopPropagation(); hear(); }
  };
  // Escape leaves the editor: back to the example it came from (a list of suggestions closes first)
  const onEscape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (isSheet()) setOpen(false);
    opener.current?.focus({ preventScroll: true });
  };
  const prime = useCallback((b: HTMLButtonElement | null) => runtime.primeOver(b, 'player'), [runtime]);

  /** Into the app with exactly this code: it waits in this browser's storage (guideCode.ts). Signed out, the same tap
   *  opens the sign-in sheet over the page (seo/inAppBrowser.ts: data-email-signin). */
  const carry = () => {
    const code = editor.current?.getCode() ?? '';
    if (!code.trim()) return;
    saveCode(code);
    if (!carryCode(code)) { setKept(false); return; }
    if (signedIn !== false) window.location.assign(href(GUIDE_OPEN));
  };
  const signIn = signedIn === false && kept && !empty ? { 'data-email-signin': '', 'data-return': href(GUIDE_OPEN), 'data-try-keep': '' } : {};

  const status = busy && !playing ? t('site.box.loading') : '';
  return (
    <div className="ld-live-in" onKeyDownCapture={onKeyDown} onKeyDown={onEscape}>
      <div className="ld-live-head">
        <button type="button" ref={prime} className="ld-listen ld-live-play" data-playing={playing} aria-disabled={empty} aria-label={t(playing ? 'learn.live.stopName' : 'learn.live.playName')} onClick={() => (playing ? stop() : hear())}>
          <PlayIcon /><span>{t(playing ? 'learn.stop' : 'learn.live.play')}</span>
        </button>
        <p className="ld-live-title" role="status">{status || t('learn.live.title')}</p>
        <button type="button" className="ld-listen ld-listen-icon-only ld-live-fold" aria-expanded={open} aria-label={t(open ? 'learn.live.fold' : 'learn.live.unfold')} onClick={() => (open ? setOpen(false) : show())}>
          <svg className="ic ic-3" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
      </div>
      <div className="ld-live-body" hidden={!open}>
        <Editor ref={editor} initialCode={first} onChange={changed} runtime={runtime} onError={(e) => setTrouble(troubleOf(e))} />
        <div className="ld-live-trouble" role="status">
          {trouble && <p>{trouble.text}{!trouble.details && playing && !busy ? ` ${t('learn.live.stillPlays')}` : ''}</p>}
          {trouble?.details && <code dir="ltr">{trouble.details}</code>}
          {trouble?.details && playing && !busy && <p>{t('learn.live.stillPlays')}</p>}
          {!kept && <p>{t('learn.live.notKept')}</p>}
        </div>
        <div className="ld-live-foot">
          <button type="button" className="ld-pill ld-live-go" aria-disabled={empty} onClick={carry} {...signIn}>{t('learn.live.go')}</button>
          {back !== null && <button type="button" className="ld-listen" onClick={() => { put(back, true); saveCode(back); setBack(null); }}>{t('learn.live.back')}</button>}
        </div>
      </div>
    </div>
  );
}

/** Whether the visitor is signed in and where the sounds are, as the public pages ask it; null: no answer. */
async function visitor(): Promise<{ signedIn: boolean; packsUrl?: string } | null> {
  try {
    const r = await fetch('/api/table', { credentials: 'same-origin', signal: AbortSignal.timeout(5000) });
    return r.ok ? await r.json() as { signedIn: boolean; packsUrl?: string } : null;
  } catch { return null; }
}

export async function mountLive(host: HTMLElement, ask: LiveAsk, opener: HTMLElement | null): Promise<LivePanel> {
  const who = await visitor();
  setSoundPacks('hosted', who?.packsUrl ?? null);
  const runtime = new RuntimeClient();
  runtime.setPrecheck(async () => ({ hang: false }));
  const saved = savedCode();
  const mine = ask.how === 'saved' || (ask.how === 'add' && saved !== null);
  const first = ask.how === 'edit' ? ask.code : ask.how === 'saved' ? saved ?? '' : saved ? addCall(saved, ask.call) : ask.run;
  if (ask.how === 'add' && saved) saveCode(first);
  host.replaceChildren();
  host.tabIndex = -1;
  const panel: { current: LivePanel | null } = { current: null };
  flushSync(() => createRoot(host).render(
    <LiveEditor first={first} mine={mine} before={ask.how === 'edit' && saved !== null && saved !== ask.code ? saved : null} opener={opener} runtime={runtime} signedIn={who?.signedIn ?? null} host={host} panel={panel} />,
  ));
  return { ask: (a, from) => panel.current?.ask(a, from) };
}
