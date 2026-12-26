import { closeChunk, SectionAnalyser, type AnalysisReport } from '@shawarma/shared';
import { getProject, inspectCode, startExportUpload, type ExportResult } from '../api';
import type { EditorHandle } from '../editor/Editor';
import { t } from '../i18n';
import { renderChunks } from '../audio/render';
import { type ExportRange, ExportRangeError, rangeExportName, resolveRange } from './range';
import { fitFacts, readTrackFacts } from './exactLength';

const EXPORT_RATE = 48000;

/**
 * Renders the song chunk by chunk in the runtime and streams each chunk as float32 to the server,
 * which normalises to -1 dBFS (offline output is float, so peaks above full scale survive and one
 * gain fixes them: no re-render) and writes WAV + MP3. The browser never holds the whole song.
 */
export async function exportSong(
  editor: EditorHandle, projectId: string, opts: { small?: boolean; name?: string; range?: ExportRange; code?: string; credit?: boolean } = {},
): Promise<ExportResult & { range: { from: number; to: number; label: string; whole?: boolean } }> {
  editor.stop();
  const code = opts.code ?? editor.getCode();   // another song's saved code (Download album), else the editor's
  const report = await inspectCode(code);
  // the range is resolved against the code being exported (sections may have moved since the popover opened)
  const range = resolveRange(opts.range ?? { kind: 'all' }, report.map ?? null);
  // an exact length: the same rule as Music for my video; the track itself is not changed
  let plays = code;
  const exact = opts.range?.kind === 'exact' ? opts.range.seconds : null;
  if (exact !== null) {
    const fit = fitFacts(await readTrackFacts(code, report.map ?? null), exact);
    if (!fit.ok) throw new ExportRangeError(t('studio.export.exactNo'));
    plays = fit.code;
    range.to = fit.plan.cycles;
  }
  const { pattern, cps } = await editor.evaluatePattern(plays);
  const upload = await startExportUpload(projectId, opts.name ?? await exportName(projectId, range, opts.code === undefined ? code : null));
  let rendered;
  try {
    rendered = await renderChunks(pattern, cps, range.from, range.to, (chs, start) => {
      if (exact !== null) closeChunk(chs, start, Math.round(exact * EXPORT_RATE), EXPORT_RATE);
      return upload.push(chs);
    }, { sampleRate: EXPORT_RATE });
  } catch (e) {
    await upload.abort();
    throw e;
  }
  if (rendered.missing.length) { await upload.abort(); throw new Error(t('studio.audio.missing', { sounds: rendered.missing.join(', ') })); }
  const result = await upload.finish({ sampleRate: rendered.sampleRate, channels: 2, small: opts.small, ...(opts.credit === false ? { credit: false } : {}) });
  // a sound that never stops ringing leaves no quiet seam: those stretches were rendered in one long
  // piece (still exact, but memory grows with their length) — tell the user why the export was heavy
  const k = rendered.kinds;
  const span = { from: range.from, to: range.to, label: range.label, whole: range.whole };
  return k && (k.long || k.single) ? { ...result, longRender: true, range: span } : { ...result, range: span };
}

/**
 * The whole track's name belongs to its saved code only (Download album reuses that MP3 as the saved track).
 * The editor's code that differs from the saved track, or that cannot be checked, is a "-draft" export.
 */
async function exportName(projectId: string, range: ReturnType<typeof resolveRange>, editorCode: string | null): Promise<string | undefined> {
  const name = rangeExportName(projectId, range);
  if (name !== undefined || editorCode === null) return name;
  const saved = await getProject(projectId).then((p) => p.code, () => null);
  return saved === editorCode ? undefined : rangeExportName(projectId, { ...range, suffix: 'draft' });
}

export async function analyseRange(editor: EditorHandle, code: string, fromSec: number, toSec: number): Promise<AnalysisReport & { missing?: string[] }> {
  editor.stop();   // live haps must not leak into the offline context
  const report = await inspectCode(code);
  const { pattern, cps } = await editor.evaluatePattern(code);
  const sections = report.map?.sections ?? [{ label: 'all', startSec: fromSec, endSec: toSec }];
  const sampleRate = 48000;
  const analyser = new SectionAnalyser(sampleRate, fromSec, sections, { tone: true });
  const { missing } = await renderChunks(pattern, cps, fromSec * cps, toSec * cps, (chs) => analyser.push(chs), { sampleRate });
  const result = analyser.report();
  return missing.length ? { ...result, missing } : result;
}
