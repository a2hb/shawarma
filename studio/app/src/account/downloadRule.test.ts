import { describe, expect, test } from 'vitest';
import { CLIP_MAX_SEC } from '@shawarma/shared';
import { canDownloadMp3, canDownloadTrack, canHideVideoMark, deviceVideoFits, downloadWall, videoMaxSeconds, type DownloadRule } from './downloadRule';
import { MAX_CLIP_SEC } from '@shawarma/shared';

const free: DownloadRule = { canExport: false, tracksTaken: [], trackOffer: true };
const taken: DownloadRule = { ...free, tracksTaken: ['t1'] };
const pro: DownloadRule = { canExport: true, trackOffer: true };

describe('one download wall', () => {
  test('a track paid for once downloads on Free, that track only; Pro downloads every track', () => {
    expect(canDownloadTrack(free, 't1')).toBe(false);
    expect(canDownloadTrack(taken, 't1')).toBe(true);
    expect(canDownloadTrack(taken, 't2')).toBe(false);
    expect(canDownloadTrack(taken, null)).toBe(false);
    expect(canDownloadTrack(pro, 't2')).toBe(true);
  });
  test('Free downloads an MP3 of any track (the server counts 3 a month, and the same version again is free); WAV stays the rule above', () => {
    const counted: DownloadRule = { ...free, freeMp3: { left: 3 } };
    expect(canDownloadMp3(counted, 't1')).toBe(true);
    expect(canDownloadTrack(counted, 't1')).toBe(false);
    // none left: still asked of the server, which knows whether this version was already taken
    expect(canDownloadMp3({ ...free, freeMp3: { left: 0 } }, 't1')).toBe(true);
    // a server from before the free downloads says nothing: the old wall
    expect(canDownloadMp3(free, 't1')).toBe(false);
    expect(canDownloadMp3(taken, 't1')).toBe(true);
  });
  test('a track download refused on Free (the track itself, or the track fitted to a video) opens the two-offer wall', () => {
    expect(downloadWall(free, 't1', 'track')).toBe('take');
    // already paid for (in another tab meanwhile): "It is yours"
    expect(downloadWall(taken, 't1', 'track')).toBe('yours');
    // no one-time product on this server, or no open track: the upgrade dialog, as before
    expect(downloadWall({ ...free, trackOffer: false }, 't1', 'track')).toBe('pro');
    expect(downloadWall(free, null, 'track')).toBe('pro');
  });
  test('an album is never one track: the upgrade dialog', () => {
    expect(downloadWall(free, 't1', 'album')).toBe('pro');
  });
  test('the parts pack stays Pro: the same wall says so beside "Take this track"; a track already taken still meets Pro', () => {
    expect(downloadWall(free, 't1', 'parts')).toBe('take-parts');
    expect(downloadWall(taken, 't1', 'parts')).toBe('pro');
    expect(downloadWall({ ...free, trackOffer: false }, 't1', 'parts')).toBe('pro');
  });
});

describe('the video saved on the device: never walled, the shawarma.example mark', () => {
  test('Free and the trial keep the mark (no switch); a paid plan or a track paid for once may turn it off', () => {
    const base = { hosted: true, plan: 'free', trial: false, tracksTaken: [] as string[] };
    expect(canHideVideoMark(base, 't1')).toBe(false);
    expect(canHideVideoMark({ ...base, plan: 'pro', trial: true }, 't1')).toBe(false);
    expect(canHideVideoMark({ ...base, plan: 'pro' }, 't1')).toBe(true);
    expect(canHideVideoMark({ ...base, plan: 'studio' }, 't1')).toBe(true);
    expect(canHideVideoMark({ ...base, tracksTaken: ['t1'] }, 't1')).toBe(true);
    expect(canHideVideoMark({ ...base, tracksTaken: ['t1'] }, 't2')).toBe(false);
    // the local app (no accounts): as today, the switch works
    expect(canHideVideoMark({ ...base, hosted: false }, null)).toBe(true);
  });
});

describe('the video saved on the device: how long', () => {
  test('Free and the trial: up to 0:30, the same as "Video for TikTok"; a paid plan or a track paid for once: 60 s', () => {
    const base = { hosted: true, plan: 'free', trial: false, tracksTaken: [] as string[] };
    expect(CLIP_MAX_SEC).toBe(30);
    expect(videoMaxSeconds(base, 't1')).toBe(CLIP_MAX_SEC);
    expect(videoMaxSeconds({ ...base, plan: 'pro', trial: true }, 't1')).toBe(CLIP_MAX_SEC);
    expect(videoMaxSeconds({ ...base, plan: 'pro' }, 't1')).toBe(MAX_CLIP_SEC);
    expect(videoMaxSeconds({ ...base, tracksTaken: ['t1'] }, 't1')).toBe(MAX_CLIP_SEC);
    expect(videoMaxSeconds({ ...base, tracksTaken: ['t1'] }, 't2')).toBe(CLIP_MAX_SEC);
    expect(videoMaxSeconds({ ...base, hosted: false }, null)).toBe(MAX_CLIP_SEC);
  });
  test('a clip fits when it is no longer than the plan\'s length (a phone\'s 30.02 s clip is 30 s)', () => {
    expect(deviceVideoFits(30, 30)).toBe(true);
    expect(deviceVideoFits(30.03, 30)).toBe(true);
    expect(deviceVideoFits(31, 30)).toBe(false);
    expect(deviceVideoFits(59.9, 60)).toBe(true);
  });
});
