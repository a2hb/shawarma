// Measures tracks for the rating: renders them (eval/engine/render.mjs), reads their notes (the check service), and keeps
// only the numbers (eval/out/engine/features/<key>.json): the sound files are deleted. No model call.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { queryNotes, type CheckNote } from '../../src/check/client';
import { measureAudio, readWav, type AudioFeatures } from '../../src/rate/audio';
import { measureNotes, type NoteFeatures, type NoteSection } from '../../src/rate/notes';
import { SOUND_DAMAGE } from './damage';
import { OUT } from './spend';

/** What is kept on disk: the notes as listed and the sound's numbers (reading the notes again costs nothing). */
interface Kept { error?: string; missing: string[]; renderMs?: number; cps: number; rows: CheckNote[]; audio: AudioFeatures | null; damaged?: Record<string, AudioFeatures> }
export interface Job { code: string; cycles: number; sections: NoteSection[]; sound?: boolean; again?: string }
export interface Measured { ok: boolean; error?: string; missing: string[]; truncated: boolean; notes: NoteFeatures | null; audio: AudioFeatures | null; damaged?: Record<string, AudioFeatures>; renderMs?: number }

export const MAX_SECONDS = 90;
const DIR = path.join(OUT, 'features');
/** Bump when a measurement changes: features are kept by code and version. */
const VERSION = 3;
export const keyOf = (j: Job) => createHash('sha1').update(JSON.stringify([VERSION, j.code, j.cycles, Boolean(j.sound), ...(j.again ? [j.again] : [])])).digest('hex').slice(0, 20);
export const cached = (j: Job): Measured | null => {
  let k: Kept;
  try { k = JSON.parse(fs.readFileSync(path.join(DIR, `${keyOf(j)}.json`), 'utf8')); } catch { return null; }
  return { ok: Boolean(k.audio), ...(k.error ? { error: k.error } : {}), missing: k.missing, truncated: k.cps > 0 && j.cycles / k.cps > MAX_SECONDS, notes: k.cps ? measureNotes(k.rows, k.cps, j.cycles, j.sections) : null, audio: k.audio, ...(k.damaged ? { damaged: k.damaged } : {}), renderMs: k.renderMs };
};

const renderAll = (jobs: object[], workers: number) => new Promise<Map<string, any>>((resolve, reject) => {
  const file = path.join(OUT, `jobs-${process.pid}.json`);
  fs.writeFileSync(file, JSON.stringify(jobs));
  const p = spawn('node', [path.join(import.meta.dirname, 'render.mjs'), file, String(workers)], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.on('close', (c) => { fs.rmSync(file, { force: true }); c ? reject(new Error(`render exited ${c}`)) : resolve(new Map(out.split('\n').filter(Boolean).map((l) => { const r = JSON.parse(l); return [r.out, r]; }))); });
});

/** Measures every job not measured before. The check service must be running (CHECK_SERVICE_URL). */
export async function measureAll(jobs: Job[], opts: { workers?: number; keepWav?: string } = {}): Promise<void> {
  fs.mkdirSync(DIR, { recursive: true });
  const todo = [...new Map(jobs.filter((j) => !fs.existsSync(path.join(DIR, `${keyOf(j)}.json`))).map((j) => [keyOf(j), j])).values()];
  const wavs = path.join(OUT, 'wav');
  for (let at = 0; at < todo.length; at += 12) {
    const part = todo.slice(at, at + 12);
    const noted = new Map<string, { cps: number; notes: CheckNote[] } | { error: string }>();
    let next = 0;
    await Promise.all(Array.from({ length: 4 }, async (_, w) => {
      while (next < part.length) { const j = part[next++]; noted.set(keyOf(j), await queryNotes(j.code, 0, j.cycles, { user: `m${w}` }).catch((e) => ({ error: String((e as Error).message) }))); }
    }));
    const ready = part.filter((j) => !('error' in noted.get(keyOf(j))!));
    const done = await renderAll(ready.map((j) => ({ code: j.code, cycles: j.cycles, maxSeconds: MAX_SECONDS, out: path.join(wavs, `${keyOf(j)}.wav`) })), opts.workers ?? Number(process.env.RENDER_WORKERS ?? 1));
    for (const j of part) {
      const n = noted.get(keyOf(j))!, file = path.join(wavs, `${keyOf(j)}.wav`), r = done.get(file);
      const m: Kept = { missing: r?.missing ?? [], renderMs: r?.renderMs, cps: 0, rows: [], audio: null };
      if ('error' in n) m.error = n.error;
      else {
        m.cps = n.cps; m.rows = n.notes;
        if (!r?.ok) m.error = r?.error ?? 'not rendered';
        else {
          const { left, right, rate } = readWav(fs.readFileSync(file));
          const spans = j.sections.map((s) => ({ label: s.label ?? '', startSec: s.start / n.cps, endSec: Math.min(MAX_SECONDS, (s.start + s.cycles) / n.cps) })).filter((s) => s.endSec > s.startSec);
          m.audio = measureAudio(left, right, rate, 1 / n.cps, spans);
          if (j.sound) m.damaged = Object.fromEntries(SOUND_DAMAGE.map((d) => { const [l, rr] = d.make(left, right, rate); return [d.id, measureAudio(l, rr, rate, 1 / n.cps, spans)]; }));
        }
      }
      fs.rmSync(file, { force: true });
      fs.writeFileSync(path.join(DIR, `${keyOf(j)}.json`), JSON.stringify(m, (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? null : v)));
    }
    console.log(`measured ${Math.min(at + 12, todo.length)}/${todo.length}`);
  }
}
