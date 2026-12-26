// The song made before signing up (landing/tryBox.ts, server demo/tryRoutes.ts), as the app takes it into a new
// account (/open?try=<id>): its code and name, and whether this account already kept it.

import { t } from '../i18n';

/** The song made before signing up (landing/tryBox.ts), to start a project from (/open?try=<id>). */
export async function triedSong(id: string): Promise<{ name: string; code: string }> {
  const res = await fetch(`/api/try/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(res.status === 404 ? t('site.tried.gone') : t('site.tried.failed', { status: String(res.status) }));
  const s = await res.json() as { request: string; code: string };
  // the request makes the name: "a sad song about my cat" -> "A sad song about my cat". The project's id is made from
  // the name's letters and digits, so a name with none ("!!!", only emoji) gets the first-track name
  const words = s.request.trim().replace(/\s+/g, ' ').slice(0, 40).trim();
  return { name: /[\p{L}\p{N}]/u.test(words) ? words[0].toUpperCase() + words.slice(1) : t('site.tried.firstName'), code: s.code };
}

/** Tells the server the song now lives in this account, as `projectId`. Never throws. */
export const markTriedKept = (id: string, projectId?: string) =>
  fetch(`/api/try/${encodeURIComponent(id)}/kept`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(projectId ? { projectId } : {}) }).then(() => undefined, () => undefined);

/** The project this account already made from the song (kept on the laptop, then again on the phone), or null. */
export async function keptProject(id: string): Promise<string | null> {
  const res = await fetch(`/api/try/${encodeURIComponent(id)}/kept`).catch(() => null);
  if (!res?.ok) return null;
  const j = await res.json().catch(() => ({})) as { projectId?: unknown };
  return typeof j.projectId === 'string' ? j.projectId : null;
}

/**
 * The track this phone made before signing up, when it is still there for the taking: the sign-in came some other way
 * than Keep (the header's Sign in), into an empty account. Null when there is none, when an account already kept it
 * (it is theirs: never a second copy), or with no answer (the local app has no such route). Never throws.
 */
export async function waitingTrack(): Promise<string | null> {
  const res = await fetch('/api/try').catch(() => null);
  if (!res?.ok) return null;
  const j = await res.json().catch(() => ({})) as { song?: { id?: unknown }; kept?: unknown };
  return typeof j.song?.id === 'string' && j.kept === false ? j.song.id : null;
}
