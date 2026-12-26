// "Video for TikTok": a 9:16 MP4 of the song's best 15-30 s. The server picks the window, the notes and the
// mark (api.ts clipPlan); here the sound is rendered (the same offline render as Export), each frame is
// drawn on a canvas (a moving roll of the song's notes and its loudness), encoded with the browser's own
// video encoder (WebCodecs: H.264, else VP8 in IVF), and both are uploaded; the server makes the MP4.
import { clipPlan, startExportUpload, type ClipPlan } from '../api';
import type { EditorHandle } from '../editor/Editor';
import { renderChunks } from '../audio/render';
import { midiOf } from '../songs/roll';
import { tokenValue } from '../theme/tokens';
import { t } from '../i18n';

export type ClipStage = 'plan' | 'sound' | 'picture' | 'mp4';
export interface ClipProgress { stage: ClipStage; done: number }
export class ClipError extends Error {}

const SAMPLE_RATE = 48000;
/**
 * The video's colours: its own tokens (tokens.css, --clip-*), read on the page when a video starts. Each video
 * is dark or light and takes one hue by its song's name, whatever the app's theme, so a feed of them varies.
 */
export type ClipColors = ReturnType<typeof clipColors>;
export const clipColors = () => ({
  dark: { bg: tokenValue('--clip-dark-bg'), ink: tokenValue('--clip-dark-ink'), dim: tokenValue('--clip-dark-dim') },
  light: { bg: tokenValue('--clip-light-bg'), ink: tokenValue('--clip-light-ink'), dim: tokenValue('--clip-light-dim') },
  hues: [1, 2, 3, 4, 5, 6].map((n) => tokenValue(`--clip-hue-${n}`)),
  /** The video's type (--clip-type-*): canvas font shorthands, sized in the video's own pixels. */
  type: {
    mark: tokenValue('--clip-type-mark'),
    title: tokenValue('--clip-type-title'),
    maker: tokenValue('--clip-type-maker'),
    line: tokenValue('--clip-type-line'),
    code: tokenValue('--clip-type-code'),
  },
  /** The track's name and its maker read right to left on an Arabic page (the lanes, the meter, the code and the
   *  progress stay left to right, as in the app). */
  rtl: typeof document !== 'undefined' && document.documentElement.dir === 'rtl',
});

/** Loudness per video frame (RMS of both channels), filled while the sound renders. */
export class Envelope {
  readonly values: Float32Array;
  private sum = 0; private n = 0; private frame = 0;
  constructor(frames: number, private samplesPerFrame: number) { this.values = new Float32Array(frames); }
  push(chs: Float32Array[]) {
    const len = chs[0].length;
    for (let i = 0; i < len; i++) {
      const l = chs[0][i], r = chs[1]?.[i] ?? l;
      this.sum += (l * l + r * r) / 2; this.n++;
      if (this.n >= this.samplesPerFrame) {
        if (this.frame < this.values.length) this.values[this.frame++] = Math.sqrt(this.sum / this.n);
        this.sum = 0; this.n = 0;
      }
    }
  }
  /** 0..1, relative to the loudest frame. */
  normalised(): Float32Array {
    let max = 0;
    for (const v of this.values) if (v > max) max = v;
    return max > 0 ? this.values.map((v) => v / max) : this.values;
  }
}

/** The roll's rows: the pitches used, high to low (no empty rows between a bass line and chords), then one row per drum sound. */
export function rollRows(notes: ClipPlan['notes']): { rowOf(n: ClipPlan['notes'][number]): number; count: number } {
  const pitches = new Set<number>(), drums: string[] = [];
  for (const n of notes) {
    const p = midiOf(n.note);
    if (p !== null) pitches.add(p); else if (!drums.includes(n.sound)) drums.push(n.sound);
  }
  const order = [...pitches].sort((a, b) => b - a);
  const at = new Map(order.map((p, i) => [p, i]));
  return {
    count: Math.max(1, order.length + drums.length),
    rowOf: (n) => { const p = midiOf(n.note); return p !== null ? at.get(p)! : order.length + drums.indexOf(n.sound); },
  };
}

const roundRect = (g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  g.beginPath(); g.roundRect(x, y, w, h, r);
};
type G = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** A stable number from a name (the video's look follows its song). */
export const nameHash = (name: string) => { let h = 2166136261; for (const c of name) h = Math.imul(h ^ c.codePointAt(0)!, 16777619); return h >>> 0; };
/** Dark for two songs in three, light for the rest; one of the six hues. */
export const clipLook = (name: string, C: ClipColors) => { const h = nameHash(name); return { theme: h % 3 === 0 ? C.light : C.dark, hue: C.hues[h % C.hues.length], dark: h % 3 !== 0 }; };
/** #rrggbb with an opacity, for the canvas. */
export const alpha = (hex: string, a: number) => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex.trim());
  return m ? `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${Math.max(0, Math.min(1, a))})` : hex;
};
/** Up to `max` lines of `text` in `width` (the last one cut with …). */
export function wrapText(g: G, text: string, width: number, max: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${w}` : w;
    if (g.measureText(next).width <= width || !line) { line = next; continue; }
    lines.push(line); line = w;
  }
  if (line) lines.push(line);
  if (lines.length > max) { lines.length = max; lines[max - 1] += '…'; }
  for (let k = 0; k < lines.length; k++) while (g.measureText(lines[k]).width > width && lines[k].length > 2) lines[k] = `${lines[k].slice(0, -2)}…`;
  return lines;
}
/** The first lines of the song's code that say something (no blank lines or comments), cut to fit. */
export function codeLines(code: string, max: number, chars: number): string[] {
  return code.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim() && !l.trim().startsWith('//'))
    .slice(0, max).map((l) => (l.length > chars ? `${l.slice(0, chars - 1)}…` : l));
}

/** The Shawarma mark (brand/Mark.tsx), `h` tall with its top left at x, y. */
function drawMark(g: G, x: number, y: number, h: number, ink: string, fill: string) {
  const k = h / 60;
  g.save(); g.translate(x - 14 * k, y - 2 * k); g.scale(k, k);
  g.lineWidth = 2.8; g.lineJoin = 'round'; g.lineCap = 'round'; g.strokeStyle = ink; g.fillStyle = fill;
  const solid = (d: string) => { const p = new Path2D(d); g.fill(p); g.stroke(p); };
  const oval = (cx: number, cy: number, rx: number, ry: number) => { g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); g.fill(); g.stroke(); };
  const line = (d: string) => g.stroke(new Path2D(d));
  solid('M20 51L20 54.2A12 6 0 0 0 44 54.2L44 51Z'); oval(32, 51, 12, 6); line('M32 40V52');
  solid('M22.8 33.5L25 40A7 3.5 0 0 0 39 40L41.2 33.5Z'); oval(32, 33.5, 9.2, 4.6);
  solid('M20.6 27L22.8 33.5A9.2 4.6 0 0 0 41.2 33.5L43.4 27Z'); oval(32, 27, 11.4, 5.7);
  solid('M18.4 20.5L20.6 27A11.4 5.7 0 0 0 43.4 27L45.6 20.5Z'); oval(32, 20.5, 13.6, 6.8);
  solid('M16.2 14L18.4 20.5A13.6 6.8 0 0 0 45.6 20.5L47.8 14Z'); oval(32, 14, 15.8, 7.9); oval(32, 14, 5.4, 2.7);
  line('M32 5.5V14');
  g.restore();
}

/**
 * Draws frame `i` of the clip. Pure drawing (no time, no randomness): the same plan draws the same video.
 * Top: the mark and the song's name. Middle: the song's sounds as coloured lanes running past a play head in the
 * centre (what plays lights up and glows; the stage's glow breathes with the loudness). Then the loudness, the
 * first lines of the song's code, and where we are in the clip.
 */
export function drawFrame(g: G, plan: ClipPlan, i: number, env: Float32Array, rows: ReturnType<typeof rollRows>, C: ClipColors, code = '') {
  const { width: W, height: H, fps } = plan;
  const now = i / fps, length = plan.toSec - plan.fromSec;
  const pad = 80;
  const { theme, hue, dark } = clipLook(plan.name, C);
  const loud = env.length ? env[Math.min(env.length - 1, i)] : 0;
  g.fillStyle = theme.bg; g.fillRect(0, 0, W, H);

  // the stage's glow, breathing with the loudness
  const cx = W / 2, cy = 980, r = 560 + 300 * loud;
  const glow = g.createRadialGradient(cx, cy, 0, cx, cy, r);
  glow.addColorStop(0, alpha(hue, (dark ? 0.26 : 0.2) + 0.22 * loud)); glow.addColorStop(1, alpha(hue, 0));
  g.fillStyle = glow; g.fillRect(0, 0, W, H);

  // the mark, then the song's name
  g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  if (plan.mark) {
    drawMark(g, pad, 92, 66, theme.ink, theme.bg);
    g.fillStyle = theme.ink; g.font = C.type.mark;
    g.fillText(plan.mark.title, pad + 62, 142);
  }
  // the name and the maker: from the reading start (right on an Arabic page)
  const nameX = C.rtl ? W - pad : pad;
  g.save();
  if (C.rtl) { g.direction = 'rtl'; g.textAlign = 'right'; }
  g.fillStyle = theme.ink; g.font = C.type.title;
  const title = wrapText(g, plan.name, W - 2 * pad, 2);
  title.forEach((line, k) => g.fillText(line, nameX, 330 + k * 124));
  let y = 330 + (title.length - 1) * 124;
  if (plan.maker) { g.fillStyle = theme.dim; g.font = C.type.maker; g.fillText(t('studio.clip.by', { name: plan.maker }), nameX, y + 76); }
  g.restore();

  // the lanes: 5 s across, the play head in the centre (what just played and what comes next both show)
  const top = 640, bottom = 1320, pxPerSec = W / 5, head = W / 2;
  const beat = plan.cps > 0 ? 1 / plan.cps / 4 : 0.5;
  g.strokeStyle = alpha(theme.ink, 0.07); g.lineWidth = 2;
  for (let b = Math.floor((now - 3) / beat); b * beat < now + 3; b++) {
    const x = head + (b * beat - now) * pxPerSec;
    g.beginPath(); g.moveTo(x, top); g.lineTo(x, bottom); g.stroke();
  }
  const sounds: string[] = [];
  for (const n of plan.notes) if (!sounds.includes(n.sound)) sounds.push(n.sound);
  const rowH = Math.min(58, (bottom - top) / rows.count), y0 = top + (bottom - top - rowH * rows.count) / 2;
  for (const n of plan.notes) {
    const x0 = head + (n.t - now) * pxPerSec, x1 = head + (n.t + n.d - now) * pxPerSec;
    if (x1 < -20 || x0 > W + 20) continue;
    const colour = C.hues[sounds.indexOf(n.sound) % C.hues.length];
    const active = n.t <= now && now < n.t + n.d;
    const fresh = active ? 1 - Math.min(1, (now - n.t) / 0.25) : 0;   // a hit swells, then settles
    const h = rowH * (0.62 + 0.3 * fresh), ny = y0 + rows.rowOf(n) * rowH + (rowH - h) / 2;
    g.save();
    if (active) { g.shadowColor = colour; g.shadowBlur = 36; }
    g.fillStyle = active ? colour : alpha(colour, n.t > now ? 0.5 : 0.2);
    roundRect(g, x0 + 2, ny, Math.max(10, x1 - x0 - 4), h, Math.min(14, h / 2)); g.fill();
    g.restore();
  }
  g.strokeStyle = theme.ink; g.lineWidth = 4;
  g.beginPath(); g.moveTo(head, top - 24); g.lineTo(head, bottom + 24); g.stroke();
  g.fillStyle = theme.ink; g.beginPath(); g.arc(head, top - 24, 9, 0, Math.PI * 2); g.fill();

  // the loudness: a mirrored band on the same time scale, played part in the hue
  const wy = 1450, wh = 84, step = 8;
  for (const played of [true, false]) {
    g.beginPath();
    const from = played ? 0 : head, to = played ? head : W;
    for (let x = from; x <= to; x += step) {
      const f = Math.round(i + ((x - head) / pxPerSec) * fps), v = f >= 0 && f < env.length ? env[f] : 0;
      g.rect(x, wy - Math.max(2, v * wh), step - 3, Math.max(4, v * wh * 2));
    }
    g.fillStyle = played ? hue : alpha(theme.ink, 0.16); g.fill();
  }

  // the code that makes it
  const lines = codeLines(code, 4, 44);
  if (lines.length) {
    g.font = C.type.code; g.fillStyle = theme.dim;
    lines.forEach((l, k) => g.fillText(l, pad, 1610 + k * 50));
  }

  // the line under the mark, and where we are in the clip
  if (plan.mark) {
    g.textAlign = 'right'; g.fillStyle = theme.ink; g.font = C.type.line;
    g.fillText(plan.mark.line, W - pad, 142); g.textAlign = 'left';
  }
  g.fillStyle = alpha(theme.ink, 0.14); roundRect(g, pad, 1858, W - 2 * pad, 8, 4); g.fill();
  g.fillStyle = hue; roundRect(g, pad, 1858, Math.max(8, (W - 2 * pad) * Math.min(1, now / length)), 8, 4); g.fill();
}

/** IVF (VP8/VP9 frames) for browsers without an H.264 encoder: a 32-byte header, then 12 bytes + data per frame. */
export function ivfHeader(fourcc: 'VP80' | 'VP90', width: number, height: number, fps: number, frames: number): Uint8Array {
  const b = new Uint8Array(32), v = new DataView(b.buffer);
  b.set([0x44, 0x4b, 0x49, 0x46]);   // DKIF
  v.setUint16(4, 0, true); v.setUint16(6, 32, true);
  for (let i = 0; i < 4; i++) b[8 + i] = fourcc.charCodeAt(i);
  v.setUint16(12, width, true); v.setUint16(14, height, true);
  v.setUint32(16, fps, true); v.setUint32(20, 1, true); v.setUint32(24, frames, true);
  return b;
}
export function ivfFrame(data: Uint8Array, pts: number): Uint8Array {
  const out = new Uint8Array(12 + data.length), v = new DataView(out.buffer);
  v.setUint32(0, data.length, true); v.setUint32(4, pts >>> 0, true); v.setUint32(8, Math.floor(pts / 2 ** 32), true);
  out.set(data, 12);
  return out;
}

type Encoding = { config: VideoEncoderConfig; codec: 'h264' | 'ivf'; fourcc?: 'VP80' | 'VP90' };

/** The first video encoder this browser has: H.264 Baseline (no B-frames, copied as is), else VP8 or VP9 (the server converts). */
export async function pickEncoder(width: number, height: number, fps: number): Promise<Encoding | null> {
  if (typeof VideoEncoder === 'undefined') return null;
  const base = { width, height, framerate: fps, bitrate: 8_000_000 };
  const options: Encoding[] = [
    { codec: 'h264', config: { ...base, codec: 'avc1.42002A', avc: { format: 'annexb' } } },
    { codec: 'h264', config: { ...base, codec: 'avc1.42E02A', avc: { format: 'annexb' } } },
    { codec: 'ivf', fourcc: 'VP80', config: { ...base, codec: 'vp8' } },
    { codec: 'ivf', fourcc: 'VP90', config: { ...base, codec: 'vp09.00.40.08' } },
  ];
  for (const o of options) {
    try { if ((await VideoEncoder.isConfigSupported(o.config)).supported) return o; } catch { /* next */ }
  }
  return null;
}

/** Encodes every frame; resolves to the bytes the server expects (Annex B H.264, or IVF). */
export async function encodeFrames(plan: ClipPlan, enc: Encoding, draw: (g: OffscreenCanvasRenderingContext2D, i: number) => void, onFrame: (i: number, of: number) => void): Promise<Uint8Array> {
  const frames = Math.max(1, Math.round((plan.toSec - plan.fromSec) * plan.fps));
  const parts: Uint8Array[] = enc.codec === 'ivf' ? [ivfHeader(enc.fourcc!, plan.width, plan.height, plan.fps, frames)] : [];
  let failure: Error | null = null;
  let index = 0;
  const encoder = new VideoEncoder({
    output: (chunk) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      parts.push(enc.codec === 'ivf' ? ivfFrame(data, index++) : data);
    },
    error: (e) => { failure = e instanceof Error ? e : new Error(String(e)); },
  });
  encoder.configure(enc.config);
  const canvas = new OffscreenCanvas(plan.width, plan.height);
  const g = canvas.getContext('2d')!;
  const us = 1e6 / plan.fps;
  for (let i = 0; i < frames; i++) {
    if (failure) break;
    draw(g, i);
    const frame = new VideoFrame(canvas, { timestamp: Math.round(i * us), duration: Math.round(us) });
    encoder.encode(frame, { keyFrame: i % (plan.fps * 2) === 0 });
    frame.close();
    while (encoder.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 4));
    if (i % 15 === 0) { onFrame(i, frames); await new Promise((r) => setTimeout(r, 0)); }
  }
  await encoder.flush();
  encoder.close();
  if (failure) throw new ClipError(t('studio.clip.encoderFailed', { error: (failure as Error).message }));
  onFrame(frames, frames);
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** The whole clip export, start to finish. Resolves to the MP4's file name in the project's exports. */
export async function exportClip(editor: EditorHandle, projectId: string, opts: { mark: boolean; credit?: boolean; onProgress(p: ClipProgress): void }): Promise<{ file: string; plan: ClipPlan }> {
  const palette = clipColors();
  editor.stop();
  const code = editor.getCode();
  opts.onProgress({ stage: 'plan', done: 0 });
  const { pattern, cps } = await editor.evaluatePattern(code);
  const plan = await clipPlan(projectId, code, cps, opts.mark);
  const enc = await pickEncoder(plan.width, plan.height, plan.fps);
  if (!enc) throw new ClipError(t('studio.clip.noEncoder'));
  // the faces the video draws in (with Arabic letters, so an Arabic page's Arabic face loads too)
  await Promise.all([palette.type.title, palette.type.maker, palette.type.code].map((f) => document.fonts.load(f, `Aa ${plan.name} ${plan.maker ?? ''}`))).catch(() => undefined);
  const name = `${projectId.slice(0, 80)}-clip`.replace(/[^\p{L}\p{N}_.-]/gu, '-');
  const upload = await startExportUpload(projectId, name, true);
  try {
    const frames = Math.max(1, Math.round((plan.toSec - plan.fromSec) * plan.fps));
    const env = new Envelope(frames, SAMPLE_RATE / plan.fps);
    const seconds = plan.toSec - plan.fromSec;
    let rendered = 0;
    const r = await renderChunks(pattern, cps, plan.fromCycle, plan.toCycle, async (chs) => {
      env.push(chs);
      await upload.push(chs);
      rendered += chs[0].length;
      opts.onProgress({ stage: 'sound', done: Math.min(1, rendered / SAMPLE_RATE / seconds) });
    }, { sampleRate: SAMPLE_RATE });
    if (r.missing.length) throw new ClipError(t('studio.audio.missing', { sounds: r.missing.join(', ') }));
    const loud = env.normalised();
    const rows = rollRows(plan.notes);
    const video = await encodeFrames(plan, enc, (g, i) => drawFrame(g, plan, i, loud, rows, palette, code), (i, of) => opts.onProgress({ stage: 'picture', done: i / of }));
    opts.onProgress({ stage: 'mp4', done: 0 });
    await upload.pushVideo(video);
    const res = await upload.finishVideo({ sampleRate: r.sampleRate, channels: 2, codec: enc.codec, fps: plan.fps, ...(opts.credit === false ? { credit: false } : {}) });
    opts.onProgress({ stage: 'mp4', done: 1 });
    return { file: res.mp4.split(/[\\/]/).pop() ?? `${name}.mp4`, plan };
  } catch (e) {
    await upload.abort();
    throw e;
  }
}
