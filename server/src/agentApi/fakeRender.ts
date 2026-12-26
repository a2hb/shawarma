// SHAWARMA_FAKE_RENDER=1 (e2e, dev): a stand-in for the render worker, so export_audio can be tried end to end
// without it. Every render is "done" at once, with a link that is not a real file.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Renderer } from './options';

export function fakeRender(publicUrl: string): Renderer {
  const jobs = new Map<string, { ownerId: string; format: string }>();
  return {
    async requestRender(a) {
      const jobId = randomUUID();
      jobs.set(jobId, { ownerId: a.ownerId, format: a.format });
      return { jobId };
    },
    async getRender(jobId, ownerId) {
      const j = jobs.get(jobId);
      if (!j || j.ownerId !== ownerId) return { status: 'failed', error: 'unknown render' };
      return { status: 'done', url: `${publicUrl}/fake-render/${jobId}.${j.format}` };
    },
    async file(jobId, ownerId) {
      const j = jobs.get(jobId);
      if (!j || j.ownerId !== ownerId) return null;
      const file = path.join(os.tmpdir(), `shawarma-fake-render-${jobId}.${j.format}`);
      await fs.writeFile(file, `not real ${j.format} audio`);
      return { path: file, name: `song.${j.format}`, format: j.format as 'mp3' | 'wav' };
    },
  };
}
