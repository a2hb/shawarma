// The gate for our own tracks (quality/passesQuality.ts) on what we already publish. No model call, no database.
//  1. every public recording of a whole track (learn-audio, 14 to 30 s of MP3) with the notes of the bars it plays
//  2. every shipped track, whole, with every check but the near-duplicate rule (needs the corpus measured: run-corpus.ts)
// `old` = the mix check the rating replaced (ai/listen.ts), on the same recordings, cut in three equal parts.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { SectionAnalyser } from '@shawarma/shared';
import { CLIP_FILES, learnClips } from '../../../studio/app/src/landing/learn/audio';
import { listen } from '../../src/ai/listen';
import { inspect, queryNotes } from '../../src/check/client';
import { clashOf, LENGTH_MAX_SEC, LENGTH_MIN_SEC, QUIET_DB } from '../../src/daily/machine';
import { passesQuality, type QualityChecks } from '../../src/quality/passesQuality';
import { measureAudio } from '../../src/rate/audio';
import { measureNotes } from '../../src/rate/notes';
import { rate } from '../../src/rate/score';
import { startCheckService } from './checkService';
import { cached } from './measure';
import { jobOf, loadCorpus } from './run-corpus';

const RATE = 48000, who = { user: 'gate' };
const FILES = path.resolve(import.meta.dirname, '../../../studio/app/public/learn-audio');
const pass: QualityChecks = { code: { ok: true }, length: { ok: true, seconds: 20 }, silence: { ok: true }, clash: { ok: true }, render: { ok: true }, loudness: { ok: true }, similar: { ok: true, score: 0 } };
const show = (name: string, rows: { id: string; ok: boolean; why: string; score: number | null }[]) => {
  console.log(`${name}: ${rows.filter((r) => r.ok).length} of ${rows.length} pass`);
  for (const r of rows.filter((x) => !x.ok)) console.log(`   ${r.id}: ${r.why}`);
};
const stop = await startCheckService();
const now = [], old = [];
for (const c of learnClips().filter((x) => x.seconds)) {
  const f = CLIP_FILES[c.key];
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(FILES, f.file), '-f', 'f32le', '-ac', '2', '-ar', String(RATE), '-'], { maxBuffer: 1 << 28 });
  const n = Math.floor(pcm.length / 8), L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = pcm.readFloatLE(i * 8); R[i] = pcm.readFloatLE(i * 8 + 4); }
  const rep = await inspect(c.code, who), cps = rep.map?.cps ?? (await queryNotes(c.code, 0, 1, who)).cps;
  const bars = Math.max(1, Math.floor((n / RATE) * cps));
  const { notes } = await queryNotes(c.code, c.begin, c.begin + bars, who);
  const sections = (rep.map?.sections ?? []).map((s) => ({ label: s.label, start: Math.max(0, s.startCycle - c.begin), end: Math.min(bars, s.startCycle + s.cycles - c.begin) })).filter((s) => s.end > s.start).map((s) => ({ label: s.label, start: s.start, cycles: s.end - s.start }));
  const audio = measureAudio(L, R, RATE, 1 / cps, sections.map((s) => ({ label: s.label, startSec: s.start / cps, endSec: (s.start + s.cycles) / cps })));
  const rating = rate({ notes: measureNotes(notes.map(([a, b, ...x]) => [a - c.begin, b - c.begin, ...x] as typeof notes[number]), cps, bars, sections), audio });
  const v = await passesQuality({ kind: 'library', code: c.code, checks: { ...pass, rating } });
  now.push({ id: c.key, ok: v.ok, why: v.reasons.join('; '), score: v.score });
  const third = n / RATE / 3, meter = new SectionAnalyser(RATE, 0, [0, 1, 2].map((k) => ({ label: String(k), startSec: k * third, endSec: (k + 1) * third })), { tone: true });
  meter.push([L, R]);
  const fix = listen(meter.report())?.findings.find((x) => x.weight === 'fix');
  old.push({ id: c.key, ok: !fix, why: fix?.kind ?? '', score: null });
}
show('public recordings, the old mix check', old);
show('public recordings, the rating', now);

const whole = [];
for (const t of loadCorpus().filter((x) => x.from === 'shipped')) {
  const m = cached(jobOf(t)), rep = await inspect(t.code, who);
  if (!m?.audio) { console.log(`   ${t.id}: not measured`); continue; }
  const seconds = rep.map ? Math.round(rep.map.durationSec) : null;
  const v = await passesQuality({ kind: 'library', code: t.code, checks: {
    code: { ok: rep.ok && !rep.issues.some((i) => ['eval_error', 'unknown_sound', 'multiple_arrange'].includes(i.kind)) },
    length: { ok: seconds !== null && seconds >= LENGTH_MIN_SEC && seconds <= LENGTH_MAX_SEC, seconds },
    silence: { ok: rep.sectionEventCounts.length > 0 && rep.sectionEventCounts.every((x) => x > 0) },
    clash: clashOf(rep), render: { ok: true }, loudness: { ok: m.audio.peakDb > QUIET_DB }, similar: { ok: true, score: 0 },
    rating: rate({ notes: m.notes, audio: m.audio, missing: m.missing }),
  } });
  whole.push({ id: t.id, ok: v.ok, why: v.reasons.join('; '), score: v.score });
}
show('shipped tracks, every check', whole);
stop();
process.exit(0);
