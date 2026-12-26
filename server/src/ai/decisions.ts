// What the user did with Claude's proposals, told to the model at the start of the next request. Reported: the
// proposals of the previous turn (decided or not), and any decision recorded since then about an older proposal
// (e.g. an accepted change that was reverted).

type Entry = { role?: unknown; [k: string]: unknown };

const clip = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const what = (p: Entry) => {
  const s = Array.isArray(p.summary) ? (p.summary as unknown[]).filter((x) => typeof x === 'string').join('; ') : '';
  return s ? `"${clip(s)}"` : 'your proposal';
};

function describe(p: Entry, d: Entry | undefined): string {
  const name = what(p);
  const partial = p.partial ? ' (the partial one from the stopped turn)' : '';
  if (!d) return `- ${name}${partial}: not applied (the user has not accepted it); none of it is in the CURRENT CODE.`;
  const reason = typeof d.reason === 'string' && d.reason.trim() ? ` Reason: ${clip(d.reason.trim(), 300)}` : '';
  if (d.status === 'rejected') return `- ${name}${partial}: rejected; none of it was applied.${reason}`;
  if (d.status === 'reverted') return `- ${name}${partial}: the user accepted it earlier and has now reverted it.${reason}`;
  const a = Number(d.accepted), t = Number(d.total);
  if (Number.isFinite(a) && Number.isFinite(t) && t > 0 && a < t)
    return `- ${name}${partial}: partly accepted, ${a} of ${t} changes applied; the rest were rejected.${reason}`;
  return `- ${name}${partial}: accepted.${reason}`;
}

/** `chat` is chat.jsonl as stored before the new request is appended. */
export function decisionPreface(chat: Entry[]): string | null {
  let lastUser = -1;
  chat.forEach((e, i) => { if (e.role === 'user') lastUser = i; });
  if (lastUser < 0) return null;
  const latest = new Map<string, Entry>();
  for (const e of chat) if (e.role === 'decision' && typeof e.proposalId === 'string') latest.set(e.proposalId, e);
  const proposals = new Map<string, Entry>();
  chat.forEach((e, i) => { if (e.role === 'proposal') proposals.set(typeof e.id === 'string' ? e.id : `legacy-${i}`, e); });

  const lines: string[] = [];
  const told = new Set<string>();
  chat.forEach((e, i) => {
    if (i <= lastUser || e.role !== 'proposal') return;
    const id = typeof e.id === 'string' ? e.id : `legacy-${i}`;
    told.add(id);
    lines.push(describe(e, latest.get(id)));
  });
  chat.forEach((e, i) => {
    if (i <= lastUser || e.role !== 'decision' || typeof e.proposalId !== 'string' || told.has(e.proposalId)) return;
    const p = proposals.get(e.proposalId);
    if (!p || latest.get(e.proposalId) !== e) return;
    told.add(e.proposalId);
    lines.push(describe(p, e));
  });
  if (lines.length === 0) return null;
  return `NOTE: What the user did with your earlier proposals:\n${lines.join('\n')}\nThe CURRENT CODE below is authoritative.`;
}
