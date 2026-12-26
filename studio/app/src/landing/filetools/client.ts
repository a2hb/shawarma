// The file tools at work (FileTool.tsx draws them): reads the visitor's file with the browser's own decoder, runs the
// tool's rules (loop.ts, length.ts, level.ts) and offers the result as a WAV made here. The file never leaves the page:
// nothing in this folder makes a request, but for "Try an example", which loads our own recordings. A count says only which
// tool was used and what it found (seo/track.ts); never a file's name, and an unreadable file is a message, not an error
// report. e2e-hosted/fileTools.spec.ts watches every request.
import { formatNumber, t } from '../../i18n';
import { claimSound, onOtherSound } from '../../audio/oneSound';
import { preferPlaybackSession } from '../../audio/audioSession';
import { track } from '../../seo/track';
import { checkSeam, fixLoop, PADDING_MS, suggest, type Audio, type Fix, type Fixed, type Seam } from './loop';
import { bestJoin, features, lineUp, type Features } from './features';
import { LENGTH_MAX_SECONDS, LENGTH_MIN_SECONDS, planLength, renderPlan, type Ending, type LengthPlan } from './length';
import { bringTo, measure, type Level } from './level';
import { loudParts, pcm16, readRate, readWav, wavHeader, wavParts } from './wav';
import { zip } from './zip';

export const MAX_SECONDS = 600;
const MAX_BYTES = 250e6;
export const MAX_FILES = 20;
const BARS = 120;

/** A file's sound; 'long' when it is over the limit, null when the browser cannot read it. */
async function decode(file: Blob): Promise<Audio | 'long' | null> {
  if (file.size > MAX_BYTES) return 'long';
  try {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const wav = readWav(bytes);
    let a: Audio | null = wav && { rate: wav.rate, ch: wav.ch.slice(0, 2) };
    if (!a) {
      let ctx: OfflineAudioContext;
      try { ctx = new OfflineAudioContext(2, 1, readRate(bytes) ?? 44100); } catch { ctx = new OfflineAudioContext(2, 1, 44100); }
      const b = await ctx.decodeAudioData(buf);
      a = { rate: b.sampleRate, ch: Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, i) => b.getChannelData(i)) };
    }
    if (a.ch[0].length < a.rate / 20) return null;
    return a.ch[0].length > a.rate * MAX_SECONDS ? 'long' : a;
  } catch { return null; }
}

/** m:ss, with tenths under ten minutes when asked. */
export function clock(seconds: number, digits = 0): string {
  const k = 10 ** digits; const all = Math.round(seconds * k);
  const m = Math.floor(all / (60 * k)); const s = (all - m * 60 * k) / k;
  return `${m}:${s.toFixed(digits).padStart(digits ? digits + 3 : 2, '0')}`;
}
/** "1:30", "90" or "1:02:00" in seconds; null when it is not a time. Arabic digits too. */
export function readClock(text: string): number | null {
  const s = text.trim().replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x660));
  if (!/^\d{1,4}(:\d{1,2}){0,2}$/.test(s)) return null;
  return s.split(':').reduce((n, p) => n * 60 + Number(p), 0);
}

/** One sound at a time: a buffer (on repeat, or once), or a planned track made a piece at a time while it plays. */
function player(win: Window, onStop: () => void) {
  let ctx: AudioContext | null = null; let run = 0; let live: AudioBufferSourceNode[] = []; let began = 0;
  const stop = () => {
    run++;
    for (const s of live) { s.onended = null; try { s.stop(); } catch { /* not started */ } }
    live = [];
    onStop();
  };
  const start = (rate: number): AudioContext => {
    stop();
    preferPlaybackSession();   // iPhone: heard with the silent switch on
    claimSound('file-tool', win);
    if (!ctx || ctx.sampleRate !== rate) { void ctx?.close(); ctx = new AudioContext({ sampleRate: rate }); }
    void ctx.resume();
    began = ctx.currentTime + 0.05;
    return ctx;
  };
  const node = (c: AudioContext, ch: Float32Array[], rate: number) => {
    const b = c.createBuffer(ch.length, ch[0].length, rate);
    ch.forEach((x, i) => b.copyToChannel(x as Float32Array<ArrayBuffer>, i));
    const s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); live.push(s);
    return s;
  };
  const undo = onOtherSound('file-tool', stop, win);
  return {
    stop,
    /** Seconds since the sound began. */
    at: () => (ctx ? Math.max(0, ctx.currentTime - began) : 0),
    buffer(ch: Float32Array[], rate: number, repeat: boolean, from = 0) {
      const c = start(rate);
      const s = node(c, ch, rate);
      s.loop = repeat; if (!repeat) s.onended = stop;
      s.start(began, from); began -= from;
    },
    stream(parts: Iterator<Float32Array[]>, rate: number) {
      const c = start(rate); const me = run; let when = began;
      const next = () => {
        if (me !== run) return;
        const p = parts.next();
        if (p.done) { const last = live.at(-1); if (last) last.onended = stop; return; }
        const s = node(c, p.value, rate);
        s.start(when); when += p.value[0].length / rate;
        if (live.length > 3) live.shift();
        win.setTimeout(next, Math.max(0, (when - c.currentTime - 8) * 1000));
      };
      next();
    },
    close() { stop(); undo(); void ctx?.close(); },
  };
}

export function installFileTools(doc: Document): () => void {
  const undo = Array.from(doc.querySelectorAll<HTMLElement>('[data-file-tool]')).map((root) => install(doc, root));
  return () => undo.forEach((u) => u());
}

function install(doc: Document, root: HTMLElement): () => void {
  const win = doc.defaultView ?? window;
  const kind = root.dataset.fileTool as 'loop' | 'length' | 'level';
  const $ = <T extends Element = HTMLElement>(name: string) => root.querySelector<T>(`[data-ft-${name}]`);
  const input = $<HTMLInputElement>('input')!; const drop = $('drop')!; const found = $('found')!; const panel = $('panel')!; const now = $('now')!;
  const playBtn = $<HTMLButtonElement>('play'); const secondBtn = $<HTMLButtonElement>('second'); const download = $<HTMLButtonElement>('download')!;
  const wave = $('wave');
  const picked = (name: string) => root.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value ?? '';
  const off = new AbortController();
  const on = (el: EventTarget | null, type: string, fn: (e: Event) => void) => el?.addEventListener(type, fn, { signal: off.signal });
  /** Lets the page show what was written before a long piece of work. */
  const paint = () => new Promise<void>((r) => { win.setTimeout(r, 30); });

  let audio: Audio | null = null; let name = ''; let shape: Features | null = null; let load = 0; let head = 0;
  const seconds = () => (audio ? audio.ch[0].length / audio.rate : 0);
  const alike = () => (shape ??= features(audio!));

  const labels = (which: HTMLButtonElement | null) => {
    for (const b of [playBtn, secondBtn]) if (b) { b.dataset.playing = String(b === which); b.textContent = b === which ? t('made.file.stop') : b.dataset.label ?? ''; }
  };
  const sound = player(win, () => { win.cancelAnimationFrame(head); wave?.style.setProperty('--head', '-1'); labels(null); });
  /** The playhead over the drawn wave: `where` gives the second of the file that sounds now. */
  const follow = (where: () => number) => {
    const draw = () => { wave?.style.setProperty('--head', String(where() / seconds())); head = win.requestAnimationFrame(draw); };
    draw();
  };
  const press = (btn: HTMLButtonElement | null, start: () => void) => on(btn, 'click', () => {
    const was = btn!.dataset.playing === 'true';
    sound.stop();
    if (was) return;
    start(); labels(btn); track('file-play', { tool: kind }, win);
  });

  const save = (parts: Uint8Array[], as: string, type = 'audio/wav') => {
    const url = URL.createObjectURL(new Blob(parts as BlobPart[], { type }));
    const a = doc.createElement('a'); a.href = url; a.download = as; doc.body.append(a); a.click(); a.remove();
    win.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const base = (n: string) => n.replace(/\.[^.]*$/, '') || 'sound';

  const drawWave = () => {
    const bars = $('bars'); if (!bars || !audio) return;
    const p = loudParts(audio, BARS); const top = Math.max(...p, 1e-6);
    bars.replaceChildren(...p.map((v) => { const s = doc.createElement('span'); s.style.setProperty('--h', `${Math.max(2, Math.round((v / top) * 100))}%`); return s; }));
  };

  // ---- the loop checker ----
  let loop: Fixed | null = null;
  /** The loop's start and end, to the sample: the sliders move in steps, so their own values would lose the exact place. */
  let span = { start: 0, end: 0 };
  const startIn = $<HTMLInputElement>('start'); const endIn = $<HTMLInputElement>('end'); const fadeIn = $<HTMLInputElement>('fade'); const intro = $<HTMLInputElement>('intro');
  const ms = (n: number) => formatNumber(Math.max(1, Math.round(n)));
  const foundWords = (s: Seam) => (s.verdict === 'gap' && s.silenceMs > PADDING_MS ? t('made.file.found.rest', { ms: ms(s.silenceMs) }) : t(`made.file.found.${s.verdict}`, { ms: ms(s.silenceMs) }));
  const showLoop = () => {
    if (!audio) return;
    const a = audio;
    const { start: s, end: e } = span;
    const fix = picked('ft-fix') as Fix;
    loop = fixLoop(a, s, e, fix, Number(fadeIn!.value));
    $('start-out')!.textContent = clock(s / a.rate, 2); $('end-out')!.textContent = clock(e / a.rate, 2);
    $('fade-out')!.textContent = t('made.file.ms', { ms: fadeIn!.value });
    $('fade-row')!.hidden = fix !== 'fade';
    wave!.style.setProperty('--from', String(s / a.ch[0].length)); wave!.style.setProperty('--to', String(e / a.ch[0].length));
    const len = loop.ch[0].length;
    // the join close up: the last 20 ms and the first 20 ms, as the ear gets them
    const n = Math.min(Math.round(a.rate * 0.02), Math.floor(len / 2)); const x = loop.ch[0];
    let top = 0.02; for (let i = 0; i < n; i++) top = Math.max(top, Math.abs(x[i]), Math.abs(x[len - 1 - i]));
    const line = (from: number, left: number) => { let d = ''; for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 200))) d += `${d ? 'L' : 'M'}${(left + (i / n) * 100).toFixed(1)} ${(30 - (x[from + i] / top) * 27).toFixed(1)}`; return d; };
    $('join-end')!.setAttribute('d', line(len - n, 0)); $('join-start')!.setAttribute('d', line(0, 100));
    $('intro-row')!.hidden = !loop.intro;
    const exact = loop.shorter ? t('made.file.shorter', { ms: ms((loop.shorter / a.rate) * 1000) }) : fix === 'fade' ? t('made.file.exact') : '';
    now.dataset.verdict = loop.seam.verdict;
    now.textContent = [t(`made.file.now.${loop.seam.verdict}`, { ms: ms(loop.seam.silenceMs) }), t('made.file.loopLength', { time: clock(len / a.rate, 2) }), exact].filter(Boolean).join(' ');
  };
  const playLoop = () => { const l = loop!; const a = audio!; const len = l.ch[0].length / a.rate; sound.buffer(l.ch, a.rate, true); follow(() => l.start / a.rate + (sound.at() % len)); };
  let again = 0;
  const loopChanged = () => {
    win.clearTimeout(again);
    again = win.setTimeout(() => { const playing = playBtn!.dataset.playing === 'true'; showLoop(); if (playing) { playLoop(); labels(playBtn); } else sound.stop(); }, 60);
  };
  const openLoop = () => {
    const a = audio!;
    const seam = checkSeam(a, 0, a.ch[0].length);
    const s = suggest(a, () => {
      const f = alike(); const all = seconds();
      const j = bestJoin(f, Math.max(1, Math.min(8, all / 4)), all * 0.9);
      return j && lineUp(a, f, j);
    });
    for (const i of [startIn!, endIn!]) i.max = String(seconds());
    span = { start: s.start, end: s.end };
    startIn!.value = String(s.start / a.rate); endIn!.value = String(s.end / a.rate);
    root.querySelector<HTMLInputElement>(`input[name="ft-fix"][value="${s.fix}"]`)!.checked = true;
    fadeIn!.value = '40'; intro!.checked = false;
    found.dataset.verdict = seam.verdict;
    found.textContent = foundWords(seam);
    showLoop();
    return seam.verdict;
  };
  if (kind === 'loop') {
    const moved = (which: 'start' | 'end') => {
      const a = audio!; const least = Math.round(a.rate / 10); const i = which === 'start' ? startIn! : endIn!;
      const to = Number(i.value) >= Number(i.max) - 0.005 && which === 'end' ? a.ch[0].length : Math.round(Number(i.value) * a.rate);
      span = which === 'start' ? { ...span, start: Math.max(0, Math.min(to, span.end - least)) } : { ...span, end: Math.min(a.ch[0].length, Math.max(to, span.start + least)) };
      i.value = String(span[which] / a.rate);
      loopChanged();
    };
    on(startIn, 'input', () => moved('start'));
    on(endIn, 'input', () => moved('end'));
    on(fadeIn, 'input', loopChanged);
    root.querySelectorAll('input[name="ft-fix"]').forEach((r) => on(r, 'change', loopChanged));
    press(playBtn, playLoop);
    press(secondBtn, () => {
      const l = loop!; const rate = audio!.rate; const n = Math.min(Math.round(rate * 1.5), l.ch[0].length);
      sound.buffer(l.ch.map((x) => { const y = new Float32Array(n * 2); y.set(x.subarray(x.length - n), 0); y.set(x.subarray(0, n), n); return y; }), rate, false);
    });
    on(download, 'click', () => {
      const l = loop!; const a = audio!; const len = l.ch[0].length;
      const keep = l.intro && intro!.checked;
      const ch = keep ? a.ch.map((x, c) => { const y = new Float32Array(l.start + len); y.set(x.subarray(0, l.start)); y.set(l.ch[c], l.start); return y; }) : l.ch;
      save(wavParts(ch, a.rate, { start: keep ? l.start : 0, end: ch[0].length }), `${base(name)}-loop.wav`);
      track('file-download', { tool: kind, how: picked('ft-fix'), now: l.seam.verdict }, win);
    });
  }

  // ---- the length changer ----
  let plan: LengthPlan | null = null;
  const target = $<HTMLInputElement>('target');
  const showLength = () => {
    if (!audio) return;
    const a = audio; const want = readClock(target!.value);
    const ok = want !== null && want >= LENGTH_MIN_SECONDS && want <= LENGTH_MAX_SECONDS;
    target!.setAttribute('aria-invalid', String(!ok));
    for (const b of [playBtn!, secondBtn!, download]) b.disabled = !ok;
    if (!ok) { now.dataset.verdict = 'gap'; now.textContent = t('made.file.badLength'); return; }
    plan = planLength(a, alike(), want, picked('ft-ending') as Ending);
    const joins = plan.pieces.length - 1;
    secondBtn!.disabled = joins < 1;
    now.dataset.verdict = plan.score >= 0.75 ? 'clean' : 'gap';
    now.textContent = [t('made.file.willBe', { time: clock(plan.seconds) }), joins ? t('made.file.joins', { count: joins }) : '', joins && plan.score < 0.75 ? t('made.file.weak') : ''].filter(Boolean).join(' ');
    $('fine')!.textContent = t('made.file.size', { mb: formatNumber(Math.max(1, Math.round((plan.length * a.ch.length * 2) / 1e6))) });
    const len = a.ch[0].length;
    $('pieces')!.replaceChildren(...plan.pieces.slice(0, 200).map((p) => { const i = doc.createElement('i'); i.style.setProperty('--n', String((p.to - p.from) / len)); i.style.setProperty('--at', String(p.from / len)); return i; }));
  };
  /** The planned track from `skip` seconds on. */
  function* from(a: Audio, p: LengthPlan, skip: number, most = Infinity): Generator<Float32Array[]> {
    let left = Math.round(skip * a.rate); let room = Math.round(most * a.rate);
    for (const part of renderPlan(a, p)) {
      const n = part[0].length;
      if (left >= n) { left -= n; continue; }
      const cut = part.map((x) => x.subarray(left, left + room)); left = 0; room -= cut[0].length;
      yield cut;
      if (room <= 0) return;
    }
  }
  if (kind === 'length') {
    let typing = 0;
    const changed = () => { sound.stop(); win.clearTimeout(typing); typing = win.setTimeout(showLength, 150); };
    on(target, 'input', changed);
    root.querySelectorAll<HTMLElement>('[data-ft-set]').forEach((b) => on(b, 'click', () => { target!.value = b.dataset.ftSet!; changed(); }));
    root.querySelectorAll('input[name="ft-ending"]').forEach((r) => on(r, 'change', changed));
    press(playBtn, () => {
      const p = plan!; const a = audio!;
      sound.stream(renderPlan(a, p), a.rate);
      follow(() => { let at = sound.at() * a.rate; for (const x of p.pieces) { if (at < x.to - x.from) return (x.from + at) / a.rate; at -= x.to - x.from; } return -1; });
    });
    press(secondBtn, () => { const p = plan!; const a = audio!; const join = (p.pieces[0].to - p.pieces[0].from) / a.rate; sound.stream(from(a, p, Math.max(0, join - 3), 6), a.rate); });
    on(download, 'click', () => void (async () => {
      const p = plan!; const a = audio!; const label = download.textContent;
      download.disabled = true; download.textContent = t('made.file.working');
      // 16-bit parts, a few at a time, so an hour does not hold the page still or fill the memory with samples
      const parts: Uint8Array[] = [wavHeader(p.length, a.ch.length, a.rate)];
      for (const part of renderPlan(a, p)) { parts.push(pcm16(part)); if (parts.length % 6 === 0) await paint(); }
      save(parts, `${base(name)}-${clock(p.seconds).replace(':', 'm')}s.wav`);
      download.textContent = label; download.disabled = false;
      track('file-download', { tool: kind, how: picked('ft-ending') }, win);
    })());
  }

  // ---- the loudness checker ----
  let files: { file: Blob; name: string; level: Level }[] = [];
  const lufs = (v: number) => (Number.isFinite(v) ? formatNumber(v, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '-∞');
  const showLevels = () => {
    const to = Number(picked('ft-level'));
    $('files')!.replaceChildren(...files.map((f) => {
      const tr = doc.createElement('tr');
      const by = to - f.level.lufs;
      const cells = [f.name, `${lufs(f.level.lufs)} LUFS`, `${lufs(f.level.peakDb)} dB`, Number.isFinite(by) ? `${by > 0 ? '+' : ''}${lufs(by)} dB` : t('made.file.silent')];
      cells.forEach((c, i) => { const td = doc.createElement(i ? 'td' : 'th'); if (!i) td.setAttribute('scope', 'row'); const b = doc.createElement('bdi'); b.textContent = c; td.append(b); td.dataset.who = [t('made.file.name'), t('made.file.loudness'), t('made.file.peak'), t('made.file.change')][i]; tr.append(td); });
      return tr;
    }));
    const loud = files.map((f) => f.level.lufs).filter(Number.isFinite);
    const apart = loud.length > 1 ? Math.max(...loud) - Math.min(...loud) : 0;
    const held = files.some((f) => f.level.peakDb + to - f.level.lufs > -1);
    now.textContent = [loud.length > 1 ? t('made.file.apart', { db: lufs(apart) }) : '', held ? t('made.file.held') : ''].filter(Boolean).join(' ');
  };
  if (kind === 'level') {
    root.querySelectorAll('input[name="ft-level"]').forEach((r) => on(r, 'change', showLevels));
    on(download, 'click', () => void (async () => {
      const to = Number(picked('ft-level')); const label = download.textContent;
      download.disabled = true;
      const out: { name: string; parts: Uint8Array[] }[] = []; const used = new Set<string>();
      for (const [i, f] of files.entries()) {
        download.textContent = t('made.file.fileOf', { n: i + 1, all: files.length }); await paint();
        const a = await decode(f.file);   // read again: twenty decoded files do not fit in a phone
        if (!a || a === 'long') continue;
        let as = base(f.name); for (let n = 2; used.has(as); n++) as = `${base(f.name)}-${n}`;
        used.add(as);
        out.push({ name: `${as}${to}LUFS.wav`, parts: wavParts(bringTo(a, to, f.level.lufs).ch, a.rate) });
      }
      if (out.length === 1) save(out[0].parts, out[0].name); else if (out.length) save(zip(out), 'loudness.zip', 'application/zip');
      download.textContent = label; download.disabled = false;
      track('file-download', { tool: kind, how: String(to) }, win);
    })());
  }

  // ---- a file comes in ----
  const open = async (list: { file: Blob; name: string }[], how: 'own' | 'example') => {
    if (!list.length) return;
    const me = ++load;
    sound.stop();
    root.dataset.busy = 'true'; found.dataset.verdict = ''; found.textContent = t('made.file.reading'); await paint();
    let what = '';
    const fail = (key: 'made.file.tooLong' | 'made.file.cantRead') => { what = 'unreadable'; panel.hidden = true; found.dataset.verdict = 'click'; found.textContent = t(key); };
    const fileName = $('name'); if (fileName) fileName.hidden = true;
    if (kind === 'level') {
      const next: typeof files = []; let bad: 'made.file.tooLong' | 'made.file.cantRead' | null = null;
      for (const [i, f] of list.slice(0, MAX_FILES).entries()) {
        found.textContent = t('made.file.fileOf', { n: i + 1, all: Math.min(MAX_FILES, list.length) }); await paint();
        const a = await decode(f.file);
        if (me !== load) return;
        if (!a || a === 'long') bad = a ? 'made.file.tooLong' : 'made.file.cantRead'; else next.push({ ...f, level: measure(a) });
      }
      if (next.length) { files = next; showLevels(); download.textContent = t(next.length > 1 ? 'made.file.downloadAll' : 'made.file.download'); panel.hidden = false; found.textContent = next.length < list.length ? t('made.file.someLeft', { count: list.length - next.length }) : ''; what = String(next.length); } else if (bad) fail(bad);
    } else {
      const a = await decode(list[0].file);
      if (me !== load) return;
      if (!a || a === 'long') fail(a ? 'made.file.tooLong' : 'made.file.cantRead');
      else {
        audio = a; name = list[0].name; shape = null;
        drawWave(); panel.hidden = false; fileName!.textContent = name; fileName!.hidden = false;
        if (kind === 'loop') what = openLoop();
        else { found.textContent = t('made.file.isLong', { time: clock(seconds()) }); wave!.style.setProperty('--from', '0'); wave!.style.setProperty('--to', '1'); showLength(); }
      }
    }
    // with a file open, the place to drop one steps back
    root.dataset.open = String(!panel.hidden);
    delete root.dataset.busy;
    found.scrollIntoView({ block: 'nearest' });   // on a small screen the answer can be under the edge: a wrong file looked like nothing
    track('file-open', { tool: kind, how, ...(what ? { found: what } : {}) }, win);
  };
  const own = (fs: FileList | null | undefined) => void open(Array.from(fs ?? [], (f) => ({ file: f, name: f.name })), 'own');
  on(input, 'change', () => { own(input.files); input.value = ''; });
  // a file dropped anywhere on the page is for the tool: a miss must not make the browser leave the page to open it
  on(doc, 'dragover', (e) => { if ((e as DragEvent).dataTransfer?.types.includes('Files')) { e.preventDefault(); drop.dataset.over = 'true'; } });
  on(doc, 'dragleave', (e) => { if (!(e as DragEvent).relatedTarget) delete drop.dataset.over; });
  on(doc, 'drop', (e) => { const fs = (e as DragEvent).dataTransfer?.files; delete drop.dataset.over; if (!fs?.length) return; e.preventDefault(); own(fs); });
  const example = $<HTMLButtonElement>('example');
  on(example, 'click', () => void (async () => {
    const urls = (example!.dataset.ftExample ?? '').split(' ').filter(Boolean);
    try {
      const got = await Promise.all(urls.map(async (u, i) => { const r = await fetch(u); if (!r.ok) throw new Error('example'); return { file: await r.blob(), name: urls.length > 1 ? `example-${i + 1}.mp3` : 'example.mp3' }; }));
      await open(got, 'example');
    } catch { found.dataset.verdict = 'click'; found.textContent = t('made.file.noExample'); found.scrollIntoView({ block: 'nearest' }); }
  })());
  on($('make'), 'click', () => track('file-make', { tool: kind }, win));
  on(doc, 'keydown', (e) => { if ((e as KeyboardEvent).key === 'Escape') sound.stop(); });
  on(win, 'pagehide', () => sound.stop());
  root.dataset.ready = 'true';
  return () => { off.abort(); sound.close(); };
}
