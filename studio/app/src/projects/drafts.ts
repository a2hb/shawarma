// Unsaved editor buffers, one per project, kept in localStorage while they differ from the saved code, so a closed
// tab or a crash never loses work. Saving (or discarding) clears the draft. A draft belongs to the signed-in
// account: the key holds the account id, the stored draft names its owner, and when another account (or nobody) uses
// this browser every other draft is removed. A track id is a slug of its name, unique only per account
// ("simple-beat" exists for everyone), so it is never a key on its own.
import { formatDate, t } from '../i18n';

export interface Draft { code: string; at: string }

const PREFIX = 'shawarma.draft.';
/** The account whose drafts are kept and offered; null: nobody signed in (drafts are off). */
let owner: string | null = null;
const key = (who: string, projectId: string) => `${PREFIX}${encodeURIComponent(who)}:${projectId}`;

const draftKeys = (storage: Storage): string[] => {
  const out: string[] = [];
  for (let i = 0; i < storage.length; i++) { const k = storage.key(i); if (k?.startsWith(PREFIX)) out.push(k); }
  return out;
};

/**
 * The account using the app now (`me.user.id`), or null. Every draft that is not this account's is removed: the last
 * person's (a shared computer), a deleted account's, and the ones stored before drafts named their account. Null
 * (not known: the server could not be reached) only turns drafts off; nothing is removed.
 */
export function setDraftOwner(userId: string | null, storage: Storage = localStorage): void {
  owner = userId || null;
  if (owner === null) return;
  try {
    const mine = `${PREFIX}${encodeURIComponent(owner)}:`;
    for (const k of draftKeys(storage)) if (!k.startsWith(mine)) storage.removeItem(k);
  } catch { /* storage unavailable */ }
}

/** Sign-out: no draft stays on this browser, and none is written after (the page's last flush on leaving). */
export function clearAllDrafts(storage: Storage = localStorage): void {
  owner = null;
  try { for (const k of draftKeys(storage)) storage.removeItem(k); } catch { /* unavailable */ }
}

/** The stored draft for a project, or null (none, unreadable, another account's, or identical to the saved code). */
export function loadDraft(projectId: string, savedCode: string, storage: Storage = localStorage): Draft | null {
  if (owner === null) return null;
  try {
    const raw = storage.getItem(key(owner, projectId));
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<Draft> & { owner?: unknown };
    if (typeof d?.code !== 'string' || typeof d.at !== 'string' || d.owner !== owner) return null;
    return d.code === savedCode ? null : { code: d.code, at: d.at };
  } catch {
    return null;
  }
}

/**
 * Keeps the draft in step with the editor: stored while `code` differs from `savedCode`, removed
 * when they match (unless `keepWhenClean`, used while an older draft is still being offered).
 * Storage errors (quota, private mode) are ignored: the draft is a safety net, not the save.
 */
export function syncDraft(projectId: string, code: string, savedCode: string, opts: { keepWhenClean?: boolean; now?: Date; storage?: Storage } = {}): void {
  if (owner === null) return;
  const storage = opts.storage ?? localStorage;
  try {
    if (code === savedCode) {
      if (!opts.keepWhenClean) storage.removeItem(key(owner, projectId));
      return;
    }
    storage.setItem(key(owner, projectId), JSON.stringify({ code, at: (opts.now ?? new Date()).toISOString(), owner }));
  } catch { /* storage full or unavailable */ }
}

export function clearDraft(projectId: string, storage: Storage = localStorage): void {
  if (owner === null) return;
  try { storage.removeItem(key(owner, projectId)); } catch { /* unavailable */ }
}

/** "today at 14:05", "yesterday at 09:12", or a date, for the restore banner. */
export function draftTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return t('studio.draft.earlier');
  const hm = formatDate(d, { hour: '2-digit', minute: '2-digit' });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  if (diff === 0) return t('studio.draft.today', { time: hm });
  if (diff === 1) return t('studio.draft.yesterday', { time: hm });
  return t('studio.draft.onDay', { day: formatDate(d), time: hm });
}
