// Shared songs as the hosted server offers them (the rules are the server's): the owner's Share box,
// the public song page at /s/<id>, and Remix. Errors carry the server's own sentence (ServerError).
import type { Taps } from '@shawarma/shared';
import { failure, OfflineError } from '../api';
import { langHeaders } from '../i18n';

/** The Share box's view of a project's shared copy. */
export interface OwnShare {
  id: string; shared: boolean; remix: boolean; plays: number; remixes: number;
  /** Versions friends made on the track's page and sent back. */
  versions?: number;
  /** The shared copy is the project's saved code (no update needed). */
  upToDate: boolean; takenDown: boolean; updatedAt: string;
}

/** A shared song as its page plays it. */
export interface SharedSong {
  id: string; name: string; code: string; maker: string | null; remix: boolean; plays: number; remixes: number;
  createdAt: string; updatedAt: string;
  /** Where the sound packs are served (self-hosted). */
  packsUrl?: string;
  /** "A track for someone": the occasion and who it is for (two fixed values; absent for any other track and from an older server). */
  for?: { occasion: string; relation: string };
}

const call = async <T,>(url: string, method = 'GET', body?: unknown): Promise<T> => {
  let res: Response;
  try {
    // the page's language goes along (the server's errors are in it)
    res = await fetch(url, body === undefined ? { method, headers: langHeaders() } : { method, headers: { 'content-type': 'application/json', ...langHeaders() }, body: JSON.stringify(body) });
  } catch { throw new OfflineError(); }
  if (!res.ok) throw await failure(res);
  return res.json() as Promise<T>;
};
const projectShare = (id: string) => `/api/projects/${encodeURIComponent(id)}/share`;

/** `blocked`: a share would be refused (taken down after a report, also as a copy of such a track). */
export const getShare = (projectId: string) => call<{ share: OwnShare | null; nickname: string | null; blocked?: boolean }>(projectShare(projectId));
/** Shares the saved song (or brings back a stopped link); `update`: refresh a shared song with the saved code;
 *  `noNickname`: a phone shares at once, with no nickname first (the page names no maker). */
export const shareSong = (projectId: string, update = false, noNickname = false) =>
  call<{ share: OwnShare; nickname?: string | null }>(projectShare(projectId), 'POST', { update, ...(noNickname ? { noNickname } : {}) });
export const stopSharing = (projectId: string) => call<{ share: OwnShare | null }>(projectShare(projectId), 'DELETE');
export const setRemixAllowed = (projectId: string, remix: boolean) => call<{ share: OwnShare }>(projectShare(projectId), 'PUT', { remix });
/** The Share box copied the embed code (share_events 'copy'); never fails the page. */
export const countEmbedCopy = (projectId: string) => call<{ ok: true }>(`${projectShare(projectId)}/copied`, 'POST', { what: 'embed' }).catch(() => undefined);
export const saveNickname = (nickname: string) => call<{ nickname: string }>('/api/account/nickname', 'PUT', { nickname });

export const songUrl = (id: string, origin = window.location.origin) => `${origin}/s/${id}`;
export const getSharedSong = (id: string) => call<SharedSong>(`/api/shares/${encodeURIComponent(id)}`);
export const countPlay = (id: string) => call<{ ok: true }>(`/api/shares/${encodeURIComponent(id)}/play`, 'POST', {}).catch(() => undefined);
export const reportSong = (id: string, reason: string) => call<{ ok: true }>(`/api/shares/${encodeURIComponent(id)}/report`, 'POST', { reason });
/** The pre-flight check for this song only (browsers without site isolation need it before playing). */
export const precheckShared = (id: string) => (code: string) =>
  call<{ ok: boolean; hang?: boolean; error?: string }>(`/api/shares/${encodeURIComponent(id)}/precheck`, 'POST', { code })
    .then((r) => ({ hang: Boolean(r.hang), ...(r.error ? { error: r.error } : {}) }));
/** Copies the song into the signed-in person's projects; resolves to the new project. `version`: a friend's version of it. */
export const remixSong = (id: string, version?: string) =>
  call<{ id: string; name: string }>(`/api/shares/${encodeURIComponent(id)}${version ? `/versions/${encodeURIComponent(version)}` : ''}/remix`, 'POST', {});

// ---- a friend's one free change of a shared track ("Change it and send it back"), and the version it makes ----

/** A friend's version of a shared track, as its page plays it. `request`: the words of the change, only for the browser that typed them. */
export interface SharedVersion {
  id: string; shareId: string; name: string; maker: string | null; code: string; madeAt: string;
  mine: boolean; request?: string; chip?: string | null;
  /** Made by taps, with no AI ("Pass the track"): what was tapped. */
  taps?: Taps;
  packsUrl?: string;
}
/** What the page may offer this visitor: the change box, their version, nothing more to try, the maker's own page, or changes off. */
export type ChangeState = 'open' | 'used' | 'spent' | 'own' | 'off';
export const CHANGE_CHIPS = ['faster', 'bass', 'darker'] as const;
export type ChangeChip = typeof CHANGE_CHIPS[number];
/** The longest change the server takes. */
export const CHANGE_MAX = 200;

const shareApi = (id: string) => `/api/shares/${encodeURIComponent(id)}`;
const versionApi = (id: string, version: string) => `${shareApi(id)}/versions/${encodeURIComponent(version)}`;
export const versionUrl = (id: string, version: string, origin = window.location.origin) => `${origin}/s/${id}/v/${version}`;
export const getChangeState = (id: string) => call<{ state: ChangeState; version?: SharedVersion; /** Own: the maker's track behind the page. */ project?: string }>(`${shareApi(id)}/change`);
/** Asks for the change: the version (made now, or made before: `used`), or `fallback` when it could not be made (`left`: it may be asked again). */
export const sendChange = (id: string, ask: { chip: ChangeChip } | { change: string }) =>
  call<{ version?: SharedVersion; used?: boolean; fallback?: boolean; left?: boolean; packsUrl?: string }>(`${shareApi(id)}/change`, 'POST', ask);
export const getVersion = (id: string, version: string) => call<SharedVersion>(versionApi(id, version));
export const reportVersion = (id: string, version: string, reason: string) => call<{ ok: true }>(`${versionApi(id, version)}/report`, 'POST', { reason });
/** The pre-flight check of the shared track AND of one friend's version of it (the page plays both). */
export const precheckSharedOr = (id: string, version: SharedVersion | null) => (code: string) =>
  call<{ ok: boolean; hang?: boolean; error?: string }>(`${version && code === version.code ? versionApi(id, version.id) : shareApi(id)}/precheck`, 'POST', { code })
    .then((r) => ({ hang: Boolean(r.hang), ...(r.error ? { error: r.error } : {}) }));

// ---- "Pass the track": a friend's taps (mute, swap a sound, tempo), with no AI; the browser sends taps, never code ----

/** "Send it back": stores the tapped track as this visitor's version (`used`: they had one already, and get it back). */
export const sendTaps = (id: string, taps: Taps) => call<{ version: SharedVersion; used?: boolean; packsUrl?: string }>(`${shareApi(id)}/taps`, 'POST', { taps });
/**
 * The pre-flight check on a page where a friend taps: the shared track and a version as before, and the track with
 * the taps on the page (`tapsOf` gives the taps that made `code`, or null when it is not a tapped copy).
 */
export const precheckTapped = (id: string, version: SharedVersion | null, tapsOf: (code: string) => Taps | null) => (code: string) => {
  const taps = tapsOf(code);
  if (!taps) return precheckSharedOr(id, version)(code);
  return call<{ ok: boolean; hang?: boolean; error?: string }>(`${shareApi(id)}/taps/precheck`, 'POST', { taps })
    .then((r) => ({ hang: Boolean(r.hang), ...(r.error ? { error: r.error } : {}) }));
};
