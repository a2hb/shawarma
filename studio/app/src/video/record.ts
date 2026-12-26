// "Save the video with sound", ON THE DEVICE: the person's clip is played into a canvas (with the shawarma.example mark
// when it stays on) and recorded with the fitted track as its sound, by the browser's own recorder (MediaRecorder) as
// an MP4. Nothing is uploaded. It takes as long as the clip (the clip plays once, silently, while it records).
//
// Which browsers can: those whose MediaRecorder records MP4 (deviceVideoType): Safari on iPhone, iPad and Mac (14.1+),
// Chrome and Edge (126+ on computers, Android). Firefox records only WebM, which a phone's photo library does not take:
// it is offered the fitted track as a file instead (with the steps to add it in a video editor).
import { tokenValue } from '../theme/tokens';
import type { Pcm } from './sound';

/** MP4 kinds the recorder is asked for, best first (H.264 + AAC plays everywhere). */
const MP4_TYPES = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1,opus', 'video/mp4'];

/** The MP4 kind this browser's recorder makes, or null: it cannot save the video by itself. */
export function deviceVideoType(win: { MediaRecorder?: { isTypeSupported(t: string): boolean }; HTMLCanvasElement?: { prototype: object } } = window as never): string | null {
  const MR = win.MediaRecorder;
  if (!MR || typeof MR.isTypeSupported !== 'function') return null;
  if (!win.HTMLCanvasElement || !('captureStream' in win.HTMLCanvasElement.prototype)) return null;
  return MP4_TYPES.find((t) => { try { return MR.isTypeSupported(t); } catch { return false; } }) ?? null;
}

/** The canvas size: the clip's own, its longer side at most 1920 (a 4K clip records as 1080p). */
export function canvasSize(width: number, height: number, max = 1920): { width: number; height: number } {
  const k = Math.min(1, max / Math.max(width, height));
  // even numbers: H.264 wants them
  return { width: Math.max(2, Math.round((width * k) / 2) * 2), height: Math.max(2, Math.round((height * k) / 2) * 2) };
}

const scaleFont = (font: string, k: number) => font.replace(/(\d+(?:\.\d+)?)px/, (_, n: string) => `${Math.round(Number(n) * k)}px`);

/** The mark: "shawarma.example" in a soft pill at the bottom, sized to the picture (the TikTok video's own type). */
function drawMark(g: CanvasRenderingContext2D, w: number, h: number) {
  const k = Math.min(w, h) / 1080;
  g.save();
  g.font = scaleFont(tokenValue('--clip-type-maker') || tokenValue('--clip-type-mark'), k);
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  const text = 'shawarma.example';
  const tw = g.measureText(text).width;
  const ph = Math.round(56 * k), pw = tw + ph;
  const x = w / 2, y = h - ph * 1.6;
  g.globalAlpha = Number(tokenValue('--op-muted')) || 1;
  g.fillStyle = tokenValue('--clip-dark-bg');
  g.beginPath(); g.roundRect(x - pw / 2, y - ph / 2, pw, ph, ph / 2); g.fill();
  g.globalAlpha = 1;
  g.fillStyle = tokenValue('--clip-dark-ink');
  g.fillText(text, x, y);
  g.restore();
}

export class RecordError extends Error {}

/**
 * Records the clip with `pcm` as its sound. `ctx`: an AudioContext made inside the person's tap (a browser starts one
 * only then). Resolves to the MP4.
 */
export async function recordVideo(opts: {
  clipUrl: string; width: number; height: number; seconds: number; pcm: Pcm; mark: boolean; type: string; ctx: AudioContext;
  onProgress?(sec: number): void; signal?: AbortSignal;
}): Promise<Blob> {
  const { ctx, pcm } = opts;
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = opts.clipUrl;
  await new Promise<void>((resolve, reject) => {
    video.addEventListener('loadeddata', () => resolve(), { once: true });
    video.addEventListener('error', () => reject(new RecordError('clip')), { once: true });
  });
  const size = canvasSize(opts.width, opts.height);
  const canvas = document.createElement('canvas');
  canvas.width = size.width; canvas.height = size.height;
  const g = canvas.getContext('2d');
  if (!g) throw new RecordError('canvas');
  const draw = () => {
    g.drawImage(video, 0, 0, size.width, size.height);
    if (opts.mark) drawMark(g, size.width, size.height);
  };
  draw();
  // the sound: the fitted track, into the recording only (not the speakers)
  if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
  const buffer = ctx.createBuffer(2, pcm.channels[0].length, pcm.sampleRate);
  buffer.copyToChannel(pcm.channels[0] as Float32Array<ArrayBuffer>, 0);
  buffer.copyToChannel(pcm.channels[1] as Float32Array<ArrayBuffer>, 1);
  const out = ctx.createMediaStreamDestination();
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(out);
  const picture = canvas.captureStream(30);
  const stream = new MediaStream([...picture.getVideoTracks(), ...out.stream.getAudioTracks()]);
  const recorder = new MediaRecorder(stream, { mimeType: opts.type, videoBitsPerSecond: 8_000_000, audioBitsPerSecond: 192_000 });
  const parts: Blob[] = [];
  recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
  let running = true;
  const frame = () => {
    if (!running) return;
    draw();
    if ('requestVideoFrameCallback' in video) video.requestVideoFrameCallback(frame);
    else requestAnimationFrame(frame);
  };
  const stopped = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });
  try {
    video.currentTime = 0;
    recorder.start(500);
    await video.play();
    const t0 = ctx.currentTime;
    source.start();
    frame();
    const timer = setInterval(() => opts.onProgress?.(Math.min(opts.seconds, ctx.currentTime - t0)), 250);
    await new Promise<void>((resolve, reject) => {
      source.onended = () => resolve();
      opts.signal?.addEventListener('abort', () => reject(new DOMException('stopped', 'AbortError')), { once: true });
    }).finally(() => clearInterval(timer));
    draw();
  } finally {
    running = false;
    try { source.stop(); } catch { /* already ended */ }
    if (recorder.state !== 'inactive') recorder.stop();
    video.pause();
    for (const tr of stream.getTracks()) tr.stop();
  }
  await stopped;
  if (opts.signal?.aborted) throw new DOMException('stopped', 'AbortError');
  return new Blob(parts, { type: opts.type.split(';')[0] });
}
