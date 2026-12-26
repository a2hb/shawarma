// Decided proposals -> chunks: what was asked, what the user did with it (accepted, partly accepted,
// rejected or reverted, and why when they said), the changed lines before and after (each hunk at most 40
// lines a side) and the summary. Big edits split into several chunks that each repeat the request.
import { hunks } from '@shawarma/shared';
import { codeFeatures, mergeFeatures } from '../features';
import { MAX_CHUNK_CHARS, type Chunk, type EditOutcome } from '../types';

export const MAX_HUNK_LINES = 40;

export interface EditInput {
  proposalId: string;
  request: string;
  summary: string[];
  baseCode: string;
  code: string;
  /** Shown in the title ("Accepted edit in <song>"). */
  projectName?: string;
  /** Default accepted. */
  outcome?: EditOutcome;
  /** Why the user rejected or reverted it, in their words. */
  reason?: string;
}

export const OUTCOME_LABEL: Record<EditOutcome, string> = {
  accepted: 'Accepted edit',
  partial: 'Partly accepted edit',
  rejected: 'Rejected edit',
  reverted: 'Reverted edit',
};

function clip(text: string, maxLines = MAX_HUNK_LINES): string {
  const lines = text.replace(/\n$/, '').split('\n');
  return lines.length <= maxLines ? lines.join('\n') : `${lines.slice(0, maxLines).join('\n')}\n// ... (${lines.length - maxLines} more lines)`;
}

export function editChunks(e: EditInput): Chunk[] {
  const changes = hunks(e.baseCode, e.code).filter((h) => h.kind === 'change');
  if (changes.length === 0) return [];
  const request = e.request.replace(/\s+/g, ' ').trim().slice(0, 300);
  const summary = e.summary.join('; ').replace(/\s+/g, ' ').trim().slice(0, 300);
  const outcome = e.outcome ?? 'accepted';
  const reason = e.reason?.replace(/\s+/g, ' ').trim().slice(0, 300) ?? '';
  const header = `Request: ${request}\nSummary: ${summary}\nOutcome: ${outcome}${reason ? `\nReason: ${reason}` : ''}\n`;
  const blocks = changes.map((h) => {
    const before = h.removed ? `Before:\n${clip(h.removed)}\n` : '';
    const after = h.added ? `After:\n${clip(h.added)}\n` : '';
    return { text: `${before}${after}`, added: h.added };
  });
  // group hunks into chunks that stay under the size limit
  const groups: (typeof blocks)[] = [];
  let cur: typeof blocks = [];
  let size = header.length;
  for (const b of blocks) {
    if (cur.length && size + b.text.length > MAX_CHUNK_CHARS) { groups.push(cur); cur = []; size = header.length; }
    cur.push(b);
    size += b.text.length;
  }
  if (cur.length) groups.push(cur);
  const title = `${OUTCOME_LABEL[outcome]}${e.projectName ? ` in ${e.projectName}` : ''}: ${request.slice(0, 80)}`;
  return groups.map((g, i) => {
    let content = `${header}${g.map((b) => b.text).join('\n')}`.trim();
    if (content.length > MAX_CHUNK_CHARS) content = `${content.slice(0, MAX_CHUNK_CHARS - 4)}\n...`;
    const features = mergeFeatures(g.map((b) => codeFeatures(b.added)));
    delete features.sections;
    features.outcome = outcome;
    if (reason) features.reason = reason;
    return {
      kind: 'edit' as const,
      sourceRef: `proposal:${e.proposalId}${groups.length > 1 ? `#${i + 1}` : ''}`,
      title: groups.length > 1 ? `${title} (${i + 1}/${groups.length})` : title,
      content,
      features,
    };
  });
}
