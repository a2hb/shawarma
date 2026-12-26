// Render PCM (CACHE_DIR/renders/<id>.f32) left behind by a server that stopped mid-render. Both colours share the
// folder, and during a deploy the old colour may still be rendering: only files older than any render can run are
// removed at startup (a render is stopped after 2 minutes plus a second per second of audio, render/index.ts).
import { sweepUploads } from '../http/exports';

export const RENDER_TMP_MAX_AGE_MS = 60 * 60_000;

/** Removes render temp files older than RENDER_TMP_MAX_AGE_MS; returns their names. */
export const sweepRenderTmp = (dir: string, now = Date.now()) => sweepUploads(dir, RENDER_TMP_MAX_AGE_MS, new Set(), now);
