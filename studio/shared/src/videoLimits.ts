// How long a video may be (shared by the server and the app).
/**
 * "Video for TikTok" draws at most this many seconds (server/src/clips/plan.ts); the video saved on the device
 * (Music for my video) is held to the same length on Free and the trial (app: account/downloadRule.ts).
 */
export const CLIP_MAX_SEC = 30;
