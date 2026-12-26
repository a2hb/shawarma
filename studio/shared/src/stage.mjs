// Shawarma web player: plays a track made of files in a browser game or on a board. Changes land on the bar line.
// A stage plays one track at a time from a list (track.json): its layers run in step, each with its own level.
//   play() stop() setIntensity(0..1) stinger(name) crossfadeTo(track) setVolume(0..1)
// The files leave room, and every move below keeps the sum of the levels at 1 or less, so nothing clips.
// (Shawarma: this file is also the script in the game files' zip, server/src/render/gamePlayer.ts. No imports.)

const RATE = 48000;
const EDGE = 0.005; // a level change that lands on a bar line is this short, and is over on the line
const LEAD = 0.05; // a change needs this long before its bar line
const DUCK = 0.5; // the music's level under a stinger

/** The first bar line at least `lead` seconds after `now`, for bars of `bar` seconds counted from `origin`. */
export const nextBar = (now, origin, bar, lead = LEAD) => origin + Math.max(0, Math.ceil((now + lead - origin) / bar - 1e-6)) * bar;

/** The level of each of `n` layers at intensity `x`: the first always plays, the others come in one after another. */
export const layerGains = (x, n) => Array.from({ length: n }, (_, i) => (i ? Math.min(1, Math.max(0, (Number(x) || 0) * (n - 1) - i + 1)) : 1));

/** The longest fade of a track going out: over before the bar after the change. */
export const fadeFor = (bar, wanted = 1.2) => Math.max(EDGE * 2, Math.min(wanted, bar * 0.9));

/** A level that knows its own future: moves can be planned over moves already planned, with no jump. */
export function level(param, value) {
  let moves = [];
  param.value = value;
  const at = (t) => {
    let v = value;
    for (const m of moves) {
      if (t < m.t0) break;
      v = t >= m.t1 ? m.to : m.from + ((m.to - m.from) * (t - m.t0)) / (m.t1 - m.t0);
    }
    return v;
  };
  return {
    at,
    /** From what it is at `t0` to `to` at `t1`; anything planned after `t0` is dropped. */
    move(to, t0, t1) {
      const from = at(t0);
      const cut = moves.find((m) => m.t0 < t0 && m.t1 > t0);
      param.cancelScheduledValues(t0);
      if (cut) { param.linearRampToValueAtTime(from, t0); cut.to = from; cut.t1 = t0; } else param.setValueAtTime(from, t0);
      param.linearRampToValueAtTime(to, t1);
      moves = [...moves.filter((m) => m.t0 < t0), { t0, t1, from, to }].slice(-8);
    },
  };
}

/**
 * A stage for the tracks of `list` (a track.json's address, or the object itself with `base`, the folder of its files).
 * `context`: an AudioContext of your own (default: one is made at the first play, inside the tap).
 */
export function createStage(list, options = {}) {
  let ctx = options.context || null;
  let master, music, duck, cur = null, next = null, voice = null;
  let x = 0, volume = options.volume ?? 1, turn = 0;
  const files = new Map(), lists = new Map();

  const live = () => ctx && typeof ctx.resume === 'function' && !('startRendering' in ctx);
  const wake = () => { if (live() && ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {}); };
  // called inside the tap, before anything is awaited: an iPhone lets sound start only there
  const open = () => {
    if (!ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      try { ctx = new AC({ sampleRate: RATE }); } catch { ctx = new AC(); }
    }
    if (!master) {
      master = ctx.createGain(); music = ctx.createGain();
      master.gain.value = volume; duck = level(music.gain, 1);
      music.connect(master); master.connect(options.output || ctx.destination);
      // play() without a tap: the sound starts at the first one. Back from another app: it goes on
      if (live() && globalThis.addEventListener) {
        for (const e of ['pointerup', 'touchend', 'keydown']) globalThis.addEventListener(e, wake, true);
        globalThis.document?.addEventListener('visibilitychange', wake);
      }
    }
    wake();
  };

  const readList = (from) => {
    if (typeof from === 'object') return Promise.resolve({ ...from, base: options.base ?? from.base ?? '' });
    if (!lists.has(from)) {
      const got = fetch(from).then((r) => { if (!r.ok) throw new Error(`${from}: ${r.status}`); return r.json(); })
        .then((j) => ({ ...j, base: new URL('.', new URL(from, globalThis.location?.href)).href }));
      got.catch(() => lists.delete(from));
      lists.set(from, got);
    }
    return lists.get(from);
  };
  // decoded at 48000 whatever the speaker runs at, so a loop's length in samples is exact
  const decode = (bytes) => new Promise((ok, no) => {
    const Off = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
    const p = new Off(2, 1, RATE).decodeAudioData(bytes, ok, no);
    if (p) p.then(ok, no);
  });
  const file = (url) => {
    if (!files.has(url)) {
      const got = fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.arrayBuffer(); }).then(decode);
      got.catch(() => files.delete(url));
      files.set(url, got);
    }
    return files.get(url);
  };
  /** A name in the list, or another track.json: its first track. */
  const find = async (name) => {
    const own = await readList(list);
    if (name === undefined || own.tracks[name]) return [name ?? Object.keys(own.tracks)[0], own];
    if (!/[./]/.test(name)) throw new Error(`no track named ${name}`);
    const other = await readList(name);
    return [Object.keys(other.tracks)[0], other];
  };
  const load = async (name) => {
    const [key, l] = await find(name);
    const t = l.tracks[key];
    const [intro, ...layers] = await Promise.all([t.intro ? file(l.base + t.intro.file) : null, ...t.layers.map((f) => file(l.base + f))]);
    return { key, t, layers, intro, bar: t.frames / RATE / t.bars };
  };
  // some browsers keep the silence an MP3 starts with, some cut it: the length tells which
  const skipOf = (buffer, frames, pad) => (buffer.length - frames - 2 * pad >= 1105 ? 1105 : 0) + pad;

  /** Sets the layers of `s` going: every one at the same moment and the same place, so they stay in step. */
  const start = (s, at) => {
    const out = ctx.createGain();
    out.connect(music);
    const gains = layerGains(x, s.layers.length);
    const run = {
      ...s, origin: at, out: level(out.gain, 1),
      nodes: s.layers.map((buffer, i) => {
        const node = ctx.createBufferSource(), g = ctx.createGain();
        const from = skipOf(buffer, s.t.frames, s.t.pad) / RATE;
        node.buffer = buffer; node.loop = !s.t.once; node.loopStart = from; node.loopEnd = from + s.t.frames / RATE;
        node.connect(g); g.connect(out);
        node.start(at, from);
        return { node, gain: level(g.gain, gains[i]) };
      }),
      end(t) { for (const n of run.nodes) n.node.stop(t); },
    };
    return run;
  };
  /** The track that waited for its bar line sounds now. */
  const settle = () => { if (next && ctx.currentTime >= next.origin) { cur = next; next = null; } };
  const fadeOut = (run, at, sec) => { run.out.move(0, at, at + sec); run.end(at + sec + 0.05); };

  const stage = {
    /** The name of the track that plays (or null), and the one that comes in at the next bar line. */
    get playing() { if (ctx) settle(); return cur ? cur.key : null; },
    get next() { if (ctx) settle(); return next ? next.key : null; },
    get intensity() { return x; },
    get context() { return ctx; },
    /** Loads a track's files (and the stingers) before they are needed. */
    async preload(name) {
      const [, l] = await find(name);
      await Promise.all([load(name), ...Object.values(l.stingers || {}).map((s) => file(l.base + s.file))]);
    },
    /** Plays a track from its start. Call it inside a tap or a key press. `intro`: its way in first, then the loop. */
    async play(name, o = {}) {
      open();
      const mine = ++turn;
      const s = await load(name);
      if (mine !== turn) return;
      const now = ctx.currentTime + 0.06;
      for (const r of [cur, next]) if (r) fadeOut(r, now - 0.05, 0.05);
      next = null;
      let at = now;
      if (o.intro && s.intro) {
        const node = ctx.createBufferSource();
        node.buffer = s.intro; node.connect(music);
        node.start(now, skipOf(s.intro, s.t.intro.frames, s.t.pad) / RATE, s.t.intro.frames / RATE);
        at = now + s.t.intro.frames / RATE;
        cur = start(s, at);
        const end = cur.end;
        cur.end = (t) => { end(t); node.stop(t); };
        const out = cur.out;
        const g = ctx.createGain(), own = level(g.gain, 1);
        node.disconnect(); node.connect(g); g.connect(music);
        cur.out = { at: out.at, move(...m) { out.move(...m); own.move(...m); } };
      } else cur = start(s, at);
      return { at };
    },
    stop(sec = 0.3) {
      turn++;
      if (ctx) for (const r of [cur, next]) if (r) fadeOut(r, ctx.currentTime, sec);
      cur = next = null;
    },
    /** 0: calm, 0.5: tense, 1: fight. The layers move at the next bar line; `now: true` moves them at once. */
    setIntensity(to, o = {}) {
      x = Math.min(1, Math.max(0, Number(to) || 0));
      if (!ctx) return null;
      settle();
      let at = null;
      for (const r of [cur, next]) {
        if (!r) continue;
        const t = o.now ? ctx.currentTime + 0.05 : nextBar(ctx.currentTime, r.origin, r.bar);
        at ??= t;
        layerGains(x, r.nodes.length).forEach((g, i) => r.nodes[i].gain.move(g, t - EDGE, t));
      }
      return at === null ? null : { at };
    },
    /** Another track comes in on the next bar line, already strong on its first beat, while this one fades out. */
    async crossfadeTo(name, o = {}) {
      open();
      const mine = ++turn;
      const s = await load(name);
      if (mine !== turn) return;
      settle();
      if (!cur) return stage.play(name);
      const now = ctx.currentTime;
      // one asked for a moment ago has not come in yet: this one takes its place
      if (next) { next.end(now); next = null; }
      const at = o.now ? now + LEAD : nextBar(now, cur.origin, cur.bar);
      const fade = fadeFor(cur.bar, o.fade);
      // the two levels are 1 together at every moment: 0.3 and 0.7 on the line, then 0 and 1
      cur.out.move(0.3, at - EDGE, at);
      cur.out.move(0, at, at + fade);
      cur.end(at + fade + 0.05);
      next = start(s, at);
      next.out.move(0.7, at - EDGE, at - EDGE / 2);
      next.out.move(1, at, at + fade);
      return { at };
    },
    /** A short sound in the track's key over the music, which goes down under it. `at`: 'now', 'beat' or 'bar'. */
    async stinger(name, o = {}) {
      open();
      const l = await readList(list);
      const s = l.stingers?.[name];
      if (!s) throw new Error(`no stinger named ${name}`);
      const buffer = await file(l.base + s.file);
      settle();
      const when = o.at || s.at || 'now';
      const now = ctx.currentTime;
      const at = when === 'now' || !cur ? now + LEAD : nextBar(now, cur.origin, when === 'bar' ? cur.bar : cur.bar / cur.t.beats);
      // one at a time: quick pick-ups cut each other short
      if (voice) { voice.g.move(0, at - EDGE, at); voice.node.stop(at + 0.01); }
      const node = ctx.createBufferSource(), g = ctx.createGain();
      node.buffer = buffer; node.connect(g); g.connect(master);
      const from = skipOf(buffer, s.frames, 0) / RATE, end = at + s.frames / RATE;
      node.start(at, from, s.frames / RATE);
      voice = { node, g: level(g.gain, 1) };
      duck.move(DUCK, at - 0.04, at);
      if (o.stop ?? s.stop) { if (next) { next.end(now); next = null; } if (cur) fadeOut(cur, at, 0.25); cur = null; turn++; }
      duck.move(1, end, end + 0.3);
      return { at };
    },
    setVolume(v) { volume = Math.min(1, Math.max(0, Number(v) || 0)); if (master) master.gain.setTargetAtTime(volume, ctx.currentTime, 0.02); },
  };
  return stage;
}
