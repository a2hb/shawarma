// One truth for every download wall: the track's WAV and MP3, the track fitted to a video (video/MusicForVideo.tsx)
// and the parts pack (export/PartsPack.tsx) all ask here, so a track paid for once ("Take this track with you",
// account/TakeTrackWall.tsx) opens the same doors everywhere. The server decides again on every download
// (server/src/http/hosted.ts canExportSong, partsPackLimit); this only picks the screen.
import { CLIP_MAX_SEC } from '@shawarma/shared';
import { MAX_CLIP_SEC } from '@shawarma/shared';

export interface DownloadRule {
  /** The plan downloads every track (Pro, the trial, a Free account from before downloads moved to Pro, the local app). */
  canExport: boolean;
  /** Free: this month's MP3s are counted (billing/entitlements.ts); the server decides at each download. */
  freeMp3?: { left: number } | null;
  /** The ids of the tracks this account paid for once. */
  tracksTaken?: readonly string[];
  /** The server sells one track once (the product is set up). */
  trackOffer: boolean;
}

/**
 * The track's MP3: every plan. On Free the server counts 3 a month and refuses the next one before anything is rendered; the
 * same version again does not count, so none left is not "no".
 */
export const canDownloadMp3 = (r: DownloadRule, id: string | null): boolean => canDownloadTrack(r, id) || Boolean(r.freeMp3);

/** The track's download (WAV and MP3, or fitted to a video): the plan, or this track paid for once. */
export const canDownloadTrack = (r: DownloadRule, id: string | null): boolean =>
  r.canExport || Boolean(id && r.tracksTaken?.includes(id));

/**
 * Which screen a refused download opens. `take`: the two offers ("Take this track", "Every track: Pro"). `take-parts`:
 * the same wall opened from the parts pack: it says the pack is part of Pro and that taking the track does not include
 * it. `yours`: the track is already paid for (another tab): "It is yours". `pro`: the upgrade dialog, as before (an
 * album, no one-time product on this server, or the parts pack of a track already taken).
 */
export function downloadWall(r: DownloadRule, id: string | null, what: 'track' | 'album' | 'parts'): 'take' | 'take-parts' | 'yours' | 'pro' {
  if (what === 'album' || !r.trackOffer || !id) return 'pro';
  const owned = Boolean(r.tracksTaken?.includes(id));
  if (what === 'parts') return owned ? 'pro' : 'take-parts';
  return owned ? 'yours' : 'take';
}

/**
 * The video saved on the device is never walled and carries the shawarma.example mark, as the video for TikTok does.
 * A paid plan (not its trial) may turn the mark off, and so may a track paid for once (that track). The local app has
 * no plans: the switch works.
 */
export function canHideVideoMark(a: { hosted: boolean; plan: string; trial: boolean; tracksTaken?: readonly string[] }, id: string | null): boolean {
  if (!a.hosted) return true;
  if (a.plan !== 'free' && !a.trial) return true;
  return Boolean(id && a.tracksTaken?.includes(id));
}

/**
 * The longest video saved on the device (Music for my video): on Free and the trial the same length as "Video for
 * TikTok" (CLIP_MAX_SEC, 0:30); a paid plan or this track paid for once, the whole 60 s.
 */
export function videoMaxSeconds(a: { hosted: boolean; plan: string; trial: boolean; tracksTaken?: readonly string[] }, id: string | null): number {
  return canHideVideoMark(a, id) ? MAX_CLIP_SEC : CLIP_MAX_SEC;
}

/** A clip of `seconds` can be saved as a video under a limit of `max` (a phone's clip runs a few frames long). */
export const deviceVideoFits = (seconds: number, max: number): boolean => seconds <= max + 0.05;
